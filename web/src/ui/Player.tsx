import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ReactNode, type Ref } from 'react'
import { Captions, ExternalLink, Maximize, Minimize, Pause, PictureInPicture, Play, RectangleHorizontal, RotateCcw, Volume1, Volume2, VolumeX } from 'lucide-react'
import { clock, spokenLength } from '../../../shared/format'
import { SPEEDS, VIEW_BUCKETS, type VideoDetail } from '../../../shared/types'
import { api } from '../api'
import { Avatar, IconButton } from './kit'

export interface PlayerHandle { seek(t: number, play?: boolean): void; time(): number; video(): HTMLVideoElement | null }
export interface PlayerProps {
  video: VideoDetail; ref?: Ref<PlayerHandle>; startAt?: number; autoplay?: boolean; muted?: boolean; hideSpeed?: boolean
  theater?: boolean; onTheater?: () => void; onTime?: (t: number) => void; top?: ReactNode; track?: boolean; global?: boolean
}
const savedSpeed = () => { const s = Number(localStorage.getItem('ideoz.speed')); return SPEEDS.includes(s) ? s : 0 }

export function Player({ video: v, ref, startAt = 0, autoplay, muted, hideSpeed, theater, onTheater, onTime, top, track = true, global = true }: PlayerProps) {
  const el = useRef<HTMLVideoElement>(null), box = useRef<HTMLDivElement>(null), rail = useRef<HTMLDivElement>(null)
  const [t, setT] = useState(startAt), [playing, setPlaying] = useState(false), [started, setStarted] = useState(false), [ended, setEnded] = useState(false), [waiting, setWaiting] = useState(false)
  const [speed, setSpeed] = useState(() => savedSpeed() || v.settings.speed), [vol, setVol] = useState(() => Number(localStorage.getItem('ideoz.volume') ?? 1)), [mute, setMute] = useState(!!muted)
  const [cc, setCc] = useState(() => localStorage.getItem('ideoz.cc') === '1'), [full, setFull] = useState(false), [idle, setIdle] = useState(false), [hover, setHover] = useState<number | null>(null), [buffered, setBuffered] = useState(0)
  const [bad, setBad] = useState(false), [floating, setFloating] = useState<{ id: string; emoji: string; x: number }[]>([])
  const D = v.duration || 0.001, idleT = useRef(0), last = useRef(startAt), views = useViews(v, track)

  const seek = useCallback((to: number, go = false) => {
    const e = el.current; if (!e) return
    e.currentTime = Math.max(0, Math.min(D - 0.02, to)); last.current = e.currentTime; setT(e.currentTime); setEnded(false)
    if (go) e.play().catch(() => {})
  }, [D])
  useImperativeHandle(ref, () => ({ seek, time: () => el.current?.currentTime ?? 0, video: () => el.current }), [seek])
  const toggle = useCallback(() => { const e = el.current; if (!e) return; e.paused ? e.play().catch(() => {}) : e.pause() }, [])
  const poke = useCallback(() => { setIdle(false); clearTimeout(idleT.current); idleT.current = window.setTimeout(() => setIdle(true), 2400) }, [])
  useEffect(() => { const e = el.current!; e.playbackRate = speed; e.defaultPlaybackRate = speed }, [speed, v.version])
  useEffect(() => { const e = el.current!; e.volume = vol; e.muted = mute }, [vol, mute])
  useEffect(() => { const f = () => setFull(document.fullscreenElement === box.current); document.addEventListener('fullscreenchange', f); return () => document.removeEventListener('fullscreenchange', f) }, [])
  useEffect(() => { setBad(false); setEnded(false) }, [v.version])

  // A smooth clock: "timeupdate" only fires four times a second.
  useEffect(() => {
    let f = 0
    const tick = () => {
      const e = el.current
      if (e && !e.paused) {
        const now = e.currentTime
        setT(now); onTime?.(now); views.saw(now / D, now, last.current)
        const hits = v.reactionList.filter(r => r.t > last.current && r.t <= now).slice(0, 4)
        if (hits.length && now - last.current < 1) {
          const add = hits.map(r => ({ id: r.id + now, emoji: r.emoji, x: 6 + Math.random() * 16 }))
          setFloating(s => [...s, ...add]); setTimeout(() => setFloating(s => s.filter(x => !add.includes(x))), 1900)
        }
        last.current = now
      }
      f = requestAnimationFrame(tick)
    }
    tick(); return () => cancelAnimationFrame(f)
  }, [v.reactionList, D, onTime])

  const setVolume = (x: number) => { x = Math.min(1, Math.max(0, Math.round(x * 20) / 20)); setVol(x); setMute(x === 0); localStorage.setItem('ideoz.volume', String(x)) }
  const pickSpeed = (s: number) => { setSpeed(s); localStorage.setItem('ideoz.speed', String(s)) }
  const fullscreen = () => { if (document.fullscreenElement) document.exitFullscreen(); else if ((box.current as any).requestFullscreen) box.current!.requestFullscreen().catch(() => {}); else (el.current as any).webkitEnterFullscreen?.() }
  const captions = () => { setCc(c => { localStorage.setItem('ideoz.cc', c ? '0' : '1'); return !c }) }
  const canCc = v.transcript.segments.length > 0

  const keys = (e: KeyboardEvent | React.KeyboardEvent) => {
    const at = e.target as HTMLElement
    if (e.ctrlKey || e.metaKey || e.altKey || /TEXTAREA|SELECT/.test(at.tagName) || (at.tagName === 'INPUT' && (at as HTMLInputElement).type !== 'range') || at.isContentEditable || document.querySelector('dialog[open]')) return
    const now = el.current?.currentTime ?? 0
    const run = ({ ArrowRight: () => seek(now + 6), l: () => seek(now + 6), ArrowLeft: () => seek(now - 6), j: () => seek(now - 6), '.': () => seek(now + 1), ',': () => seek(now - 1), k: toggle, ' ': toggle, f: fullscreen, ArrowUp: () => setVolume(vol + 0.1), ArrowDown: () => setVolume(vol - 0.1), m: () => setMute(m => !m), c: canCc && captions } as Record<string, (() => void) | false>)[e.key.length === 1 ? e.key.toLowerCase() : e.key]
    if (!run || (e.key === ' ' && at.closest('button,a,[role=tab]')) || (e.key.startsWith('Arrow') && at.closest('[role=tablist],[role=menu],[role=radiogroup]'))) return
    e.preventDefault(); poke(); run()
  }
  const latest = useRef(keys); latest.current = keys
  useEffect(() => { if (!global) return; const f = (e: KeyboardEvent) => latest.current(e); addEventListener('keydown', f); return () => removeEventListener('keydown', f) }, [global])

  const where = (x: number) => { const r = rail.current!.getBoundingClientRect(); return Math.min(1, Math.max(0, (x - r.left) / r.width)) }
  const scrub = useRef(false)
  const line = cc && canCc ? v.transcript.segments.find(s => t >= s.start && t < s.end) : null
  const cta = v.cta && (v.cta.when === 'always' ? started : ended) ? v.cta : null
  const frame = hover === null ? 0 : Math.min(99, Math.floor(hover * 100))
  const marks = useMemo(() => v.commentList.filter(c => c.t !== null && !c.parentId), [v.commentList])
  const Vol = mute || vol === 0 ? VolumeX : vol < 0.5 ? Volume1 : Volume2
  return (
    <div ref={box} className={`player ${playing && idle ? 'quiet' : ''} ${full ? 'full' : ''}`} style={{ '--ratio': (v.width || 16) / (v.height || 9) } as any} onPointerMove={poke} onPointerLeave={() => playing && setIdle(true)} onKeyDown={global ? undefined : keys}>
      <video ref={el} key={v.version} src={`/media/${v.id}/video.mp4?v=${v.version}`} poster={v.hasThumb ? `/media/${v.id}/thumb.jpg?v=${v.version}` : undefined} playsInline preload="metadata" autoPlay={autoplay} muted={mute}
        onLoadedMetadata={e => { e.currentTarget.playbackRate = speed; if (startAt) e.currentTarget.currentTime = Math.min(startAt, D - 0.1) }}
        onPlay={() => { setPlaying(true); setStarted(true); setEnded(false); poke(); views.begin() }} onPause={() => { setPlaying(false); views.flush() }} onEnded={() => { setEnded(true); setPlaying(false); views.end() }}
        onWaiting={() => setWaiting(true)} onPlaying={() => setWaiting(false)} onError={() => setBad(true)} onClick={toggle} onDoubleClick={fullscreen}
        onSeeked={e => { setT(e.currentTarget.currentTime); onTime?.(e.currentTarget.currentTime) }} onProgress={e => { const b = e.currentTarget.buffered; if (b.length) setBuffered(b.end(b.length - 1) / D) }} />
      {top}
      {floating.map(f => <span key={f.id} className="fly" style={{ right: `${f.x}%` }} aria-hidden="true">{f.emoji}</span>)}
      {line && <div className="caption"><span>{line.text}</span></div>}
      {waiting && playing && <span className="spinner over"><i /></span>}
      {bad && <div className="player-bad" role="alert"><b>This video did not load.</b><button type="button" className="btn plain" onClick={() => { setBad(false); el.current?.load() }}>Try again</button></div>}
      {cta && <a className={`cta ${ended ? 'end' : ''}`} href={cta.url} target="_blank" rel="noopener noreferrer" style={{ background: cta.color }} onClick={() => views.clicked()}>{cta.label}<ExternalLink size={14} /></a>}
      {!started && !bad && <div className="start-card">
        <button type="button" className="big-play" aria-label={`Play, ${spokenLength(D / speed)}`} onClick={toggle}><Play size={34} fill="currentColor" /></button>
        {!hideSpeed && D > 20 && <div className="start-speed"><select aria-label="Speed" value={speed} onChange={e => pickSpeed(+e.target.value)}>{SPEEDS.map(s => <option key={s} value={s}>{s}×</option>)}</select><span>{speed !== 1 && <s>{spokenLength(D)}</s>}{spokenLength(D / speed)}</span></div>}
      </div>}
      {ended && <button type="button" className="again" onClick={() => seek(0, true)}><RotateCcw size={18} />Watch again</button>}
      <div className="controls" onClick={e => e.stopPropagation()}>
        <div ref={rail} className="rail" role="slider" tabIndex={0} aria-label="Position" aria-valuemin={0} aria-valuemax={Math.round(D)} aria-valuenow={Math.round(t)} aria-valuetext={clock(t)}
          onPointerDown={e => { if ((e.target as HTMLElement).closest('.mark')) return; scrub.current = true; e.currentTarget.setPointerCapture(e.pointerId); seek(where(e.clientX) * D) }}
          onPointerMove={e => { const p = where(e.clientX); setHover(p); if (scrub.current) seek(p * D) }} onPointerUp={() => { scrub.current = false }} onPointerLeave={() => setHover(null)}>
          <div className="rail-line"><i className="buffered" style={{ width: `${buffered * 100}%` }} /><i className="done" style={{ width: `${t / D * 100}%` }} /></div>
          {v.chapters.filter(c => c.t > 0).map(c => <i key={c.t + c.title} className="notch" style={{ left: `${c.t / D * 100}%` }} />)}
          <i className="knob" style={{ left: `${t / D * 100}%` }} />
          {v.reactionList.slice(0, 50).map(r => <span key={r.id} className="mark emoji" title={`${r.author} ${clock(r.t)}`} style={{ left: `${r.t / D * 100}%` }} onClick={() => seek(r.t)}>{r.emoji}</span>)}
          {marks.map(c => <button type="button" key={c.id} className="mark" aria-label={`Comment by ${c.author} at ${clock(c.t!)}`} title={`${c.author}: ${c.body.slice(0, 80)}`} style={{ left: `${c.t! / D * 100}%` }} onClick={() => seek(c.t!)}><Avatar person={{ name: c.author, avatar: c.avatar }} size={20} /></button>)}
          {hover !== null && <div className="peek" style={{ left: `clamp(80px, ${hover * 100}%, calc(100% - 80px))` }}>{v.hasSprite && <i style={{ backgroundImage: `url(/media/${v.id}/sprite.jpg?v=${v.version})`, backgroundPosition: `${-(frame % 10) * 160}px ${-Math.floor(frame / 10) * 90}px` }} />}
            <span>{v.chapters.findLast(c => c.t <= hover * D)?.title}</span><b>{clock(hover * D)}</b></div>}
        </div>
        <div className="control-row">
          <IconButton label={playing ? 'Pause (K)' : 'Play (K)'} onClick={toggle}>{playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}</IconButton>
          <span className="vol"><IconButton label={mute ? 'Unmute (M)' : 'Mute (M)'} onClick={() => { if (mute && vol === 0) setVolume(0.5); else setMute(!mute) }}><Vol size={19} /></IconButton><input type="range" min={0} max={1} step={0.05} value={mute ? 0 : vol} aria-label="Volume" onChange={e => setVolume(+e.target.value)} /></span>
          <span className="time">{clock(t)}<em> / {clock(D)}</em></span><span className="gap" />
          {!hideSpeed && <select className="speed" aria-label="Playback speed" value={speed} onChange={e => pickSpeed(+e.target.value)}>{SPEEDS.map(s => <option key={s} value={s}>{s}×</option>)}</select>}
          {canCc && <IconButton label="Captions (C)" aria-pressed={cc} onClick={captions}><Captions size={20} /></IconButton>}
          {'pictureInPictureEnabled' in document && document.pictureInPictureEnabled && <IconButton label="Mini player" onClick={() => document.pictureInPictureElement ? document.exitPictureInPicture() : el.current!.requestPictureInPicture().catch(() => {})}><PictureInPicture size={19} /></IconButton>}
          {onTheater && !full && <IconButton label={theater ? 'Default view' : 'Theatre mode'} aria-pressed={theater} onClick={onTheater}><RectangleHorizontal size={20} /></IconButton>}
          <IconButton label={full ? 'Leave full screen (F)' : 'Full screen (F)'} onClick={fullscreen}>{full ? <Minimize size={19} /> : <Maximize size={19} />}</IconButton>
        </div>
      </div>
    </div>
  )
}

/** Reports which parts were watched, for the owner's insights. */
function useViews(v: VideoDetail, on: boolean) {
  const st = useRef({ id: '', asking: false, buckets: Array(VIEW_BUCKETS).fill(0) as number[], seconds: 0, sentAt: 0, cta: false, dirty: false }).current
  const send = (beacon = false) => {
    if (!st.id || !st.dirty) return
    st.dirty = false; st.sentAt = performance.now()
    const body = { buckets: st.buckets.join(''), seconds: st.seconds, cta: st.cta }, url = `/api/views/${st.id}`
    if (beacon) navigator.sendBeacon(url, JSON.stringify(body)); else api('POST', url, body).catch(() => {})
  }
  useEffect(() => { const f = () => { if (document.visibilityState === 'hidden') send(true) }; document.addEventListener('visibilitychange', f); addEventListener('pagehide', f); return () => { document.removeEventListener('visibilitychange', f); removeEventListener('pagehide', f); send(true) } }, [])
  return {
    begin() { if (!on || st.id || st.asking) return; st.asking = true; api<{ id: string }>('POST', `/api/videos/${v.id}/views`, {}).then(r => { st.id = r.id }).catch(() => { st.asking = false }) },
    saw(p: number, now: number, before: number) {
      const step = now - before
      if (step > 0 && step < 1.5) st.seconds += step
      const i = Math.min(VIEW_BUCKETS - 1, Math.floor(p * VIEW_BUCKETS)), from = step > 0 && step < 1.5 ? Math.floor(before / (v.duration || 1) * VIEW_BUCKETS) : i
      for (let k = Math.max(0, from); k <= i; k++) st.buckets[k] = 1
      st.dirty = true
      if (performance.now() - st.sentAt > 5000) send()
    },
    end() { st.buckets[VIEW_BUCKETS - 1] = 1; st.dirty = true; send() }, flush: () => send(), clicked() { st.cta = true; st.dirty = true; send() },
  }
}
