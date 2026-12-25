import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ArrowLeft, ArrowLeftToLine, ArrowRightToLine, AudioLines, Film, Pause, Play, Plus, Redo2, Scissors, SplitSquareHorizontal, Trash2, Undo2 } from 'lucide-react'
import { clipLength, insertAt, isUntouched, MIN_CLIP, outputToSource, removeRange, removeSource, restoreSource, sourceToOutput, splitAt, totalLength } from '../../../shared/edl'
import { clock } from '../../../shared/format'
import type { Clip, Segment, VideoCard } from '../../../shared/types'
import { api, message } from '../api'
import { oops, plural, toast, useData, useTitle } from '../lib'
import { Button, Choice, Confirm, Empty, IconButton, Logo, Modal, Spinner } from '../ui/kit'

interface Source { title: string; duration: number; hasAudio: boolean; segments: Segment[] }
interface EditData { clips: Clip[]; edited: boolean; title: string; width: number; height: number; sources: Record<string, Source> }
interface Peaks { rate: number; peaks: number[] }

export default function Edit() {
  const { id = '' } = useParams(), { data, error } = useData<EditData>(`/api/videos/${id}/edit`)
  useTitle('Edit')
  if (error) return <Empty title="This video cannot be edited" action={<Link className="btn primary" to={`/share/${id}`}>Back to the video</Link>}>{message(error)}</Empty>
  return data ? <Editor key={id} id={id} data={data} /> : <Spinner />
}

function Editor({ id, data }: { id: string; data: EditData }) {
  const nav = useNavigate(), [sources, setSources] = useState(data.sources), [peaks, setPeaks] = useState<Record<string, Peaks>>({})
  const [hist, setHist] = useState({ list: [data.clips], at: 0 }), clips = hist.list[hist.at], total = totalLength(clips)
  const [t, setT] = useState(0), [playing, setPlaying] = useState(false), [sel, setSel] = useState<{ from: number; to: number } | null>(null), [pick, setPick] = useState<number | null>(null)
  const [zoom, setZoom] = useState(1), [dialog, open] = useState<'insert' | 'revert' | 'leave' | null>(null), [busy, wait] = useState(false), [side, setSide] = useState(true)
  const changed = hist.at > 0 && JSON.stringify(clips) !== JSON.stringify(data.clips)
  const videos = useRef<Record<string, HTMLVideoElement | null>>({}), playRef = useRef({ clips, t, playing }); playRef.current = { clips, t, playing }
  const srcs = useMemo(() => [...new Set([id, ...clips.map(c => c.src)])], [clips, id])
  const at = outputToSource(clips, t)

  useEffect(() => { for (const s of srcs) if (!peaks[s]) api<Peaks>('GET', `/api/videos/${id}/waveform/${s}`).then(p => setPeaks(x => ({ ...x, [s]: p })), () => {}) }, [srcs])
  useEffect(() => { const f = (e: BeforeUnloadEvent) => { if (changed && !busy) { e.preventDefault(); e.returnValue = '' } }; addEventListener('beforeunload', f); return () => removeEventListener('beforeunload', f) }, [changed, busy])

  const apply = useCallback((next: Clip[], keep?: number) => {
    if (!next.length) return void toast('That would remove the whole video.', { bad: true })
    setHist(h => ({ list: [...h.list.slice(0, h.at + 1), next].slice(-200), at: Math.min(h.at + 1, 199) })); setSel(null); setPick(null)
    setT(x => Math.min(keep ?? x, totalLength(next)))
  }, [])
  const undo = () => setHist(h => ({ ...h, at: Math.max(0, h.at - 1) })), redo = () => setHist(h => ({ ...h, at: Math.min(h.list.length - 1, h.at + 1) }))
  useEffect(() => { setT(x => Math.min(x, total)); setSel(null); setPick(null) }, [hist.at])

  /* Playback runs straight off the originals and hops over the cuts, so there is nothing to wait for. */
  const place = useCallback((to: number, play: boolean) => {
    const { clips } = playRef.current, p = outputToSource(clips, to); if (!p) return
    for (const [s, v] of Object.entries(videos.current)) if (v && s !== p.src && !v.paused) v.pause()
    const v = videos.current[p.src]; if (!v) return
    if (Math.abs(v.currentTime - p.t) > 0.04) v.currentTime = p.t
    if (play) v.play().catch(() => {}); else v.pause()
  }, [])
  const seek = useCallback((to: number) => { to = Math.max(0, Math.min(totalLength(playRef.current.clips), to)); setT(to); place(to, playRef.current.playing) }, [place])
  const toggle = useCallback(() => {
    const { t, clips, playing } = playRef.current
    if (playing) { setPlaying(false); Object.values(videos.current).forEach(v => v?.pause()) }
    else { const from = t >= totalLength(clips) - 0.05 ? 0 : t; setT(from); setPlaying(true); place(from, true) }
  }, [place])
  useEffect(() => { if (!playing) place(t, false) }, [t, playing, clips])
  useEffect(() => {
    if (!playing) return
    let f = 0, index = outputToSource(clips, playRef.current.t)?.index ?? 0
    const step = () => {
      const c = clips[index], v = c && videos.current[c.src]
      if (v && !v.seeking) {
        const base = totalLength(clips.slice(0, index))
        if (v.currentTime >= c.end - 0.015 || v.ended) {
          index++
          const n = clips[index]
          if (!n) { v.pause(); setPlaying(false); setT(total); return }
          const nv = videos.current[n.src]!
          if (nv !== v) v.pause()
          if (nv !== v || Math.abs(nv.currentTime - n.start) > 0.05) nv.currentTime = n.start
          nv.play().catch(() => {}); setT(base + clipLength(c) + 0.001)
        } else setT(base + Math.max(0, v.currentTime - c.start))
      }
      f = requestAnimationFrame(step)
    }
    place(playRef.current.t, true); f = requestAnimationFrame(step)
    return () => cancelAnimationFrame(f)
  }, [playing, clips])

  const removeSel = () => {
    if (sel) apply(removeRange(clips, sel.from, sel.to), sel.from)
    else if (pick !== null) { const start = totalLength(clips.slice(0, pick)); apply(clips.filter((_, i) => i !== pick), start) }
    else toast('Drag across the waveform to choose what to remove, or click a clip.')
  }
  const split = () => { const n = splitAt(clips, t); n.length === clips.length ? toast('Move the playhead to where you want the split.') : apply(n) }
  const quiet = async () => {
    wait(true)
    try {
      let next = clips
      for (const s of srcs) if (sources[s]?.hasAudio && clips.some(c => c.src === s)) for (const g of await api<{ start: number; end: number }[]>('GET', `/api/videos/${id}/silences/${s}`)) next = removeSource(next, s, g.start, g.end)
      const saved = total - totalLength(next)
      if (saved < 0.2) toast('No long pauses found.')
      else if (!next.length) toast('This video is silent all the way through, so nothing was removed.')
      else { apply(next); toast(`Removed ${saved.toFixed(1)} seconds of silence. Ctrl+Z brings it back.`) }
    } catch (e) { oops(e) } finally { wait(false) }
  }
  const move = (i: number, d: number) => { const n = [...clips]; [n[i], n[i + d]] = [n[i + d], n[i]]; apply(n) }
  const save = async () => { wait(true); try { await api('PUT', `/api/videos/${id}/edit`, { clips }); nav(`/share/${id}`) } catch (e) { oops(e); wait(false) } }
  const revert = async () => { wait(true); try { await api('DELETE', `/api/videos/${id}/edit`); nav(`/share/${id}`) } catch (e) { oops(e); wait(false) } }

  const keys = (e: KeyboardEvent) => {
    if (/INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName) && (e.target as HTMLInputElement).type !== 'range' || document.querySelector('dialog[open]')) return
    const mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase()
    const run = mod ? (k === 'z' ? (e.shiftKey ? redo : undo) : k === 'y' ? redo : null) : ({ ' ': (e.target as HTMLElement).closest('button,a') ? null : toggle, k: toggle, s: split, delete: removeSel, backspace: removeSel, arrowleft: () => seek(t - (e.shiftKey ? 1 : 0.1)), arrowright: () => seek(t + (e.shiftKey ? 1 : 0.1)), home: () => seek(0), end: () => seek(total), escape: () => { setSel(null); setPick(null) } } as Record<string, (() => void) | null>)[k]
    if (run) { e.preventDefault(); run() }
  }
  const kr = useRef(keys); kr.current = keys
  useEffect(() => { const f = (e: KeyboardEvent) => kr.current(e); addEventListener('keydown', f); return () => removeEventListener('keydown', f) }, [])
  const original = isUntouched(clips, id, sources[id].duration)
  return (
    <div className="editor">
      <header className="watch-top">
        <Link to={`/share/${id}`} className="back" onClick={e => { if (changed) { e.preventDefault(); open('leave') } }}><ArrowLeft size={18} /><Logo /></Link>
        <b className="editor-title">{data.title}</b>
        <div className="row">{data.edited && <Button kind="ghost" onClick={() => open('revert')}>Revert to original</Button>}<Button kind="primary" disabled={!changed || busy} onClick={save}>Save changes</Button></div>
      </header>
      <div className="editor-main">
        <div className="editor-view" style={{ '--ratio': (data.width || 16) / (data.height || 9) } as any}>
          <div className="editor-frame">{srcs.map(s => <video key={s} ref={v => { videos.current[s] = v }} src={`/media/${id}/part/${s}`} preload="auto" playsInline hidden={at?.src !== s} onLoadedMetadata={() => { if (!playRef.current.playing) place(playRef.current.t, false) }} onClick={toggle} />)}</div>
        </div>
        {side && <Script clips={clips} sources={sources} srcs={srcs} main={id} t={t} seek={seek} apply={apply} onClose={() => setSide(false)} />}
      </div>
      <div className="editor-tools" role="toolbar" aria-label="Editing tools">
        <IconButton label={playing ? 'Pause' : 'Play'} className="play" onClick={toggle}>{playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}</IconButton>
        <span className="time">{clock(t, true)}<em> / {clock(total, true)}</em></span>
        <Button icon={<SplitSquareHorizontal size={16} />} onClick={split} title="S">Split</Button>
        <Button icon={<Trash2 size={16} />} onClick={removeSel} title="Delete" disabled={!sel && pick === null}>Remove</Button>
        <IconButton label="Undo (Ctrl+Z)" disabled={hist.at === 0} onClick={undo}><Undo2 size={18} /></IconButton>
        <IconButton label="Redo (Ctrl+Y)" disabled={hist.at === hist.list.length - 1} onClick={redo}><Redo2 size={18} /></IconButton>
        <Button icon={<AudioLines size={16} />} disabled={busy || !srcs.some(s => sources[s]?.hasAudio)} onClick={quiet}>Remove silences</Button>
        <Button icon={<Plus size={16} />} onClick={() => open('insert')}>Add video</Button>
        {pick !== null && clips.length > 1 && <span className="row"><IconButton label="Move clip left" disabled={pick === 0} onClick={() => move(pick, -1)}><ArrowLeftToLine size={17} /></IconButton><IconButton label="Move clip right" disabled={pick === clips.length - 1} onClick={() => move(pick, 1)}><ArrowRightToLine size={17} /></IconButton></span>}
        <span className="gap" />
        {!side && <Button kind="ghost" onClick={() => setSide(true)}>Transcript</Button>}
        <label className="zoom">Zoom<input type="range" min={1} max={20} step={0.5} value={zoom} onChange={e => setZoom(+e.target.value)} /></label><Button kind="ghost" disabled={zoom === 1} onClick={() => setZoom(1)}>Fit</Button>
      </div>
      <Timeline {...{ id, clips, peaks, sources, t, sel, setSel, pick, setPick, zoom, seek, apply, total }} />
      <p className="editor-hint">{original ? 'Drag across the waveform to mark a part, then press Remove. Drag the ends of a clip to trim it.' : `${plural(clips.length, 'clip')}, ${clock(total)} long. Click a scissors mark to bring back what was cut there. The original is always kept.`}</p>
      {dialog === 'insert' && <Insert id={id} t={t} total={total} onClose={() => open(null)} onPick={async (src, where) => { try { const p = await api<Source & { src: string; clips: Clip[] }>('POST', `/api/videos/${id}/parts`, { src }); setSources(s => ({ ...s, [p.src]: s[p.src] ?? p })); const pos = where === 'start' ? 0 : where === 'end' ? total : t; apply(insertAt(clips, p.clips, pos), pos); toast(`Added “${p.title}”`) } catch (e) { oops(e) } }} />}
      {dialog === 'revert' && <Confirm title="Go back to the original?" yes="Revert" text="All cuts and added clips are removed. The full recording is still here." onClose={() => open(null)} onYes={revert} />}
      {dialog === 'leave' && <Confirm danger title="Leave without saving?" yes="Leave" text="Your edits will be lost." onClose={() => open(null)} onYes={() => nav(`/share/${id}`)} />}
    </div>
  )
}

interface TimelineProps { id: string; clips: Clip[]; peaks: Record<string, Peaks>; sources: Record<string, Source>; t: number; sel: { from: number; to: number } | null; setSel: (s: { from: number; to: number } | null) => void; pick: number | null; setPick: (i: number | null) => void; zoom: number; seek: (t: number) => void; apply: (c: Clip[], keep?: number) => void; total: number }
function Timeline({ id, clips: real, peaks, sources, t, sel, setSel, pick, setPick, zoom, seek, apply, total }: TimelineProps) {
  const box = useRef<HTMLDivElement>(null), [width, setWidth] = useState(900), drag = useRef<{ x: number; at: number; clip: number } | null>(null)
  const [trim, setTrim] = useState<{ i: number; side: 'start' | 'end'; x: number; clip: Clip; px: number } | null>(null)
  const clips = trim ? real.map((c, i) => i === trim.i ? trim.clip : c) : real
  useEffect(() => { const o = new ResizeObserver(([e]) => setWidth(e.contentRect.width)); o.observe(box.current!); return () => o.disconnect() }, [])
  const px = trim?.px ?? Math.max(1, width - 32) * zoom / total, len = totalLength(clips)
  useEffect(() => { const b = box.current!, x = t * px; if (!drag.current && !trim && (x < b.scrollLeft + 20 || x > b.scrollLeft + width - 60)) b.scrollLeft = x - width / 3 }, [t, px])
  const when = (x: number) => { const r = box.current!.getBoundingClientRect(); return Math.max(0, Math.min(total, (x - r.left + box.current!.scrollLeft - 16) / px)) }
  let start = 0
  const gap = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800].find(s => s * px >= 64) ?? 3600
  const bounds = (i: number): [number, number] => {
    const c = real[i], p = real[i - 1], n = real[i + 1]
    return [p?.src === c.src && p.end <= c.start ? p.end : 0, n?.src === c.src && n.start >= c.end ? n.start : sources[c.src].duration]
  }
  return (
    <div className="timeline" ref={box}>
      <div className="track" style={{ width: Math.max(len, total) * px + 32 }}
        onPointerDown={e => { if (e.button || (e.target as HTMLElement).closest('button,.grip')) return; e.currentTarget.setPointerCapture(e.pointerId); const at = when(e.clientX); drag.current = { x: e.clientX, at, clip: Number((e.target as HTMLElement).closest<HTMLElement>('[data-clip]')?.dataset.clip ?? -1) }; setSel(null) }}
        onPointerMove={e => { const d = drag.current; if (d && (sel || Math.abs(e.clientX - d.x) > 4)) { const x = when(e.clientX); setSel({ from: Math.min(d.at, x), to: Math.max(d.at, x) }) } }}
        onPointerUp={e => { const d = drag.current; drag.current = null; if (!d) return; if (!sel || Math.abs(e.clientX - d.x) <= 4) { setSel(null); seek(d.at); setPick(d.clip >= 0 && real.length > 1 ? d.clip : null) } else { setPick(null); seek(sel.from) } }}>
        <div className="ruler">{Array.from({ length: Math.min(2000, Math.floor(len / gap) + 1) }, (_, i) => <span key={i} style={{ left: i * gap * px + 16 }}>{gap < 1 ? (i * gap).toFixed(1) : clock(i * gap)}</span>)}</div>
        {clips.map((c, i) => {
          const left = start * px + 16, w = clipLength(c) * px, prev = clips[i - 1], cut = prev && prev.src === c.src && c.start - prev.end > 0.03 ? c.start - prev.end : 0
          start += clipLength(c)
          const [lo, hi] = bounds(i)
          const grip = (side: 'start' | 'end') => <span className={`grip ${side}`} role="slider" tabIndex={0} aria-label={`${side === 'start' ? 'Start' : 'End'} of clip ${i + 1}`} aria-valuenow={Math.round(c[side] * 10) / 10} aria-valuemin={lo} aria-valuemax={hi}
            onKeyDown={e => { const d = e.key === 'ArrowLeft' ? -0.1 : e.key === 'ArrowRight' ? 0.1 : 0; if (d) { e.preventDefault(); e.stopPropagation(); const v = side === 'start' ? Math.max(lo, Math.min(c.end - 0.2, c.start + d)) : Math.min(hi, Math.max(c.start + 0.2, c.end + d)); apply(real.map((x, j) => j === i ? { ...x, [side]: v } : x)) } }}
            onPointerDown={e => { e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); setTrim({ i, side, x: e.clientX, clip: real[i], px }) }}
            onPointerMove={e => { if (!trim || trim.i !== i || trim.side !== side) return; const d = (e.clientX - trim.x) / trim.px, o = real[i]; setTrim({ ...trim, clip: side === 'start' ? { ...o, start: Math.max(lo, Math.min(o.end - 0.2, o.start + d)) } : { ...o, end: Math.min(hi, Math.max(o.start + 0.2, o.end + d)) } }) }}
            onPointerUp={() => { if (trim) { const n = real.map((x, j) => j === i ? trim.clip : x), moved = Math.abs(trim.clip.start - real[i].start) + Math.abs(trim.clip.end - real[i].end) >= MIN_CLIP; setTrim(null); if (moved) apply(n, side === 'end' ? totalLength(n.slice(0, i + 1)) : totalLength(n.slice(0, i))) } }} />
          return <div key={i} data-clip={i} className={`clip ${pick === i ? 'picked' : ''} ${c.src === id ? '' : 'guest'}`} style={{ left, width: Math.max(3, w) }}>
            <Wave peaks={peaks[c.src]} from={c.start} to={c.end} width={w} />
            {c.src !== id && w > 90 && <small><Film size={12} />{sources[c.src]?.title}</small>}{grip('start')}{grip('end')}
            {cut > 0 && !trim && <button type="button" className="cut" title={`Bring back ${cut.toFixed(1)} s`} aria-label={`Bring back ${cut.toFixed(1)} seconds cut here`} onClick={() => apply(restoreSource(real, c.src, prev.end, c.start))}><Scissors size={12} /></button>}
          </div>
        })}
        {sel && <div className="selection" style={{ left: sel.from * px + 16, width: (sel.to - sel.from) * px }}><b>{(sel.to - sel.from).toFixed(1)} s</b></div>}
        <div className="playhead" style={{ left: t * px + 16 }} />
      </div>
    </div>
  )
}
function Wave({ peaks, from, to, width }: { peaks?: Peaks; from: number; to: number; width: number }) {
  const path = useMemo(() => {
    if (!peaks?.peaks.length || width < 2) return ''
    const bars = Math.min(4000, Math.max(1, Math.floor(width / 3))), a = from * peaks.rate, span = (to - from) * peaks.rate / bars
    let d = ''
    for (let i = 0; i < bars; i++) { let m = 0; for (let k = Math.floor(a + i * span); k <= a + (i + 1) * span; k++) m = Math.max(m, peaks.peaks[k] ?? 0); const h = Math.max(1.5, m * 0.42); d += `M${(i + 0.5) / bars * 1000} ${50 - h}V${50 + h}` }
    return d
  }, [peaks, from, to, width])
  return <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true"><path d={path} vectorEffect="non-scaling-stroke" /></svg>
}

function Script({ clips, sources, srcs, main, t, seek, apply, onClose }: { clips: Clip[]; sources: Record<string, Source>; srcs: string[]; main: string; t: number; seek: (t: number) => void; apply: (c: Clip[]) => void; onClose: () => void }) {
  const [marked, mark] = useState<Set<string>>(new Set()), last = useRef<string | null>(null), [q, setQ] = useState('')
  const lines = useMemo(() => srcs.flatMap(src => (sources[src]?.segments ?? []).map((s, i) => ({ ...s, src, key: `${src}:${i}`, out: sourceToOutput(clips, src, (s.start + s.end) / 2) }))), [clips, sources, srcs])
  const click = (k: string, shift: boolean) => mark(m => { const n = new Set(m); if (shift && last.current) { const a = lines.findIndex(l => l.key === last.current), b = lines.findIndex(l => l.key === k); lines.slice(Math.min(a, b), Math.max(a, b) + 1).forEach(l => n.add(l.key)) } else n.has(k) ? n.delete(k) : n.add(k); last.current = k; return n })
  const cut = () => { let n = clips; for (const l of lines) if (marked.has(l.key)) n = removeSource(n, l.src, l.start, l.end); mark(new Set()); apply(n) }
  return <aside className="script-side"><header><h2>Edit by transcript</h2><Button kind="ghost" onClick={onClose}>Hide</Button></header>
    {!lines.length ? <div className="quiet-note"><b>No transcript</b><p>With a transcript you can cut sentences by ticking them. Turn it on in Settings.</p></div> : <>
      <input placeholder="Search" aria-label="Search transcript" value={q} onChange={e => setQ(e.target.value)} />
      <ol>{lines.filter(l => !q || l.text.toLowerCase().includes(q.toLowerCase())).map(l => <li key={l.key} className={`${l.out === null ? 'gone' : ''} ${l.out !== null && Math.abs(t - l.out) <= (l.end - l.start) / 2 ? 'now' : ''} ${l.src === main ? '' : 'guest'}`}>
        {l.out === null ? <><span>{l.text}</span><button type="button" onClick={() => apply(restoreSource(removeSource(clips, l.src, l.start, l.end), l.src, l.start, l.end))}>Bring back</button></>
          : <label><input type="checkbox" checked={marked.has(l.key)} onChange={() => {}} onClick={e => click(l.key, e.shiftKey)} /><span onDoubleClick={() => seek(Math.max(0, l.out! - (l.end - l.start) / 2))}>{l.text}</span></label>}</li>)}</ol>
      {marked.size > 0 && <Button kind="danger" icon={<Scissors size={16} />} onClick={cut}>Cut {plural(marked.size, 'line')}</Button>}</>}
  </aside>
}

function Insert({ id, t, total, onPick, onClose }: { id: string; t: number; total: number; onPick: (src: string, where: 'start' | 'here' | 'end') => void; onClose: () => void }) {
  const [q, setQ] = useState(''), [where, setWhere] = useState<'start' | 'here' | 'end'>(t > 0.1 && t < total - 0.1 ? 'here' : 'end')
  // A pasted link works too.
  const link = q.match(/([0-9a-f]{32})/)?.[1], list = useData<VideoCard[]>(link ? null : `/api/videos?q=${encodeURIComponent(q || '')}`), one = useData<VideoCard>(link ? `/api/videos/${link}` : null)
  const rows = (link ? one.data ? [one.data] : [] : list.data ?? []).filter(v => v.status === 'ready')
  return <Modal title="Add a video" onClose={onClose}>
    <Choice label="Where" value={where} onChange={setWhere} options={[{ value: 'start', label: 'At the start' }, { value: 'here', label: `At ${clock(t)}` }, { value: 'end', label: 'At the end' }]} />
    <input autoFocus placeholder="Search your videos, or paste a link" aria-label="Search your videos, or paste a link" value={q} onChange={e => setQ(e.target.value)} />
    <ul className="insert-list">{rows.map(v => <li key={v.id}><button type="button" onClick={() => { onClose(); onPick(v.id, where) }}><img src={`/media/${v.id}/thumb.jpg?v=${v.version}`} alt="" loading="lazy" /><span><b>{v.title}</b><small>{clock(v.duration)}{v.id === id && ', this video'}</small></span></button></li>)}</ul>
    {!rows.length && !list.loading && <p className="note">{one.error ? message(one.error) : 'No videos found.'}</p>}
  </Modal>
}
