import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { Archive, ArchiveRestore, ArrowLeft, Check, Clock, Copy, Download, FileText, ImagePlus, Link2, MessageCircle, MoreHorizontal, PanelRightClose, PanelRightOpen, Pencil, Plus, Scissors, Search, Send, Share2, Trash2, X } from 'lucide-react'
import { clock, parseTime } from '../../../shared/format'
import { EMOJIS, SPEEDS, type Comment, type Reaction, type Segment, type VideoDetail, type VideoSettings } from '../../../shared/types'
import { api, ApiError, message } from '../api'
import { ago, copyLink, copyText, oops, plural, toast, useApp, useData, useTitle } from '../lib'
import { Avatar, Button, Choice, Confirm, IconButton, Logo, Menu, Prompt, Spinner, Switch } from '../ui/kit'
import { Player, type PlayerHandle } from '../ui/Player'
import { ShareDialog } from '../ui/ShareDialog'
import { Gate } from './Gate'

type Tab = 'activity' | 'transcript' | 'insights' | 'settings'
export default function Share() {
  const { id = '' } = useParams(), [q, setQ] = useSearchParams(), nav = useNavigate(), { boot } = useApp()
  const { data: v, error, reload, setData } = useData<VideoDetail>(`/api/videos/${id}`)
  const player = useRef<PlayerHandle>(null), [now, setNow] = useState(0), [tab, setTab] = useState<Tab>('activity'), [side, setSide] = useState(true), [theater, setTheater] = useState(false)
  const [dialog, open] = useState<'share' | 'delete' | 'retitle' | null>(null), [skipEmail, setSkip] = useState(() => sessionStorage.getItem(`ideoz.email.${id}`) === '1')
  const fresh = q.get('new') === '1', startAt = parseTime(q.get('t'))
  useTitle(v?.title ?? 'Video')
  const working = v && (v.status === 'processing' || v.status === 'recording'), later = v?.status === 'ready' && (!v.hasSprite || ['queued', 'running'].includes(v.transcript.status))
  useEffect(() => { if (!working && !later) return; const t = setInterval(reload, working ? 700 : 2500); return () => clearInterval(t) }, [working, later, reload])
  const onTime = useCallback((t: number) => setNow(Math.floor(t * 5) / 5), [])
  if (error && !v) return error instanceof ApiError ? <Gate id={id} error={error} onOpen={reload} /> : <Gate id={id} error={new ApiError(0, message(error))} onOpen={reload} />
  if (!v) return <Spinner />
  if (v.settings.emailGate === 'ask' && !v.mine && !boot.user && !skipEmail) return <AskEmail id={id} onDone={() => { sessionStorage.setItem(`ideoz.email.${id}`, '1'); setSkip(true) }} />

  const save = async (b: object) => { try { setData(await api<VideoDetail>('PATCH', `/api/videos/${id}`, b)); return true } catch (e) { oops(e); return false } }
  const seek = (t: number) => { player.current?.seek(t, true); if (innerWidth < 900) document.querySelector('.player')?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }
  const tabs: [Tab, string][] = [['activity', 'Activity'], ...((v.mine || v.settings.transcript) && v.hasAudio ? [['transcript', 'Transcript'] as [Tab, string]] : []), ...(v.mine ? [['insights', 'Insights'], ['settings', 'Settings']] as [Tab, string][] : [])]
  const watchLater = async () => { try { await api('POST', `/api/videos/${id}/later`, { on: !v.watchLater }); setData(d => ({ ...d, watchLater: !d.watchLater })); toast(v.watchLater ? 'Removed from Watch later' : 'Added to Watch later') } catch (e) { oops(e) } }
  return (
    <div className={`watch ${side ? '' : 'solo'} ${theater ? 'theater' : ''}`}>
      <header className="watch-top">
        {boot.user ? <Link to="/library" className="back" aria-label="Back to library"><ArrowLeft size={18} /><Logo /></Link> : <Link to="/" className="back"><Logo /></Link>}
        <div className="row">
          {v.mine && v.status === 'ready' && <Link className="btn plain" to={`/edit/${id}`}><Scissors size={16} /><span>Edit</span></Link>}
          <Button icon={<Link2 size={16} />} onClick={() => copyLink(id)}>Copy link</Button>
          <Button kind="primary" icon={<Share2 size={16} />} onClick={() => open('share')}>Share</Button>
          <Menu label="More options" className="boxed" button={<MoreHorizontal size={18} />} items={[
            v.mine && { label: 'Rename', icon: <Pencil size={16} />, run: () => open('retitle') },
            v.canDownload && v.status === 'ready' && { label: 'Download', icon: <Download size={16} />, run: () => { location.href = `/media/${id}/download` } },
            !!boot.user && { label: v.watchLater ? 'Remove from Watch later' : 'Watch later', icon: <Clock size={16} />, run: watchLater },
            v.mine && { label: 'Duplicate', icon: <Copy size={16} />, run: async () => { try { const r = await api('POST', `/api/videos/${id}/duplicate`); toast('Copy made'); nav(`/share/${r.id}`) } catch (e) { oops(e) } } },
            v.mine && null,
            v.mine && (v.archived ? { label: 'Restore', icon: <ArchiveRestore size={16} />, run: () => save({ archived: false }) } : { label: 'Archive', icon: <Archive size={16} />, run: async () => { if (await save({ archived: true })) toast('Video archived', { action: { label: 'Undo', run: () => save({ archived: false }) } }) } }),
            v.mine && v.archived && { label: 'Delete for good', icon: <Trash2 size={16} />, danger: true, run: () => open('delete') },
          ]} />
        </div>
      </header>
      <div className="watch-main">
        {fresh && v.mine && <div className="banner good" role="status"><Check size={18} /><span><b>Your video is ready to share.</b> The link is on your clipboard.</span><Button onClick={() => copyLink(id)}>Copy again</Button><IconButton label="Dismiss" onClick={() => { q.delete('new'); setQ(q, { replace: true }) }}><X size={16} /></IconButton></div>}
        {v.mine && v.archived && <div className="banner"><span>This video is archived. Its link still works.</span><Button onClick={() => save({ archived: false })}>Restore</Button></div>}
        {v.mine && v.error && v.status === 'ready' && <div className="banner bad"><span>{v.error}</span></div>}
        <div className="player-wrap">
          {v.status === 'ready' ? <Player ref={player} video={v} startAt={startAt} autoplay={startAt > 0} onTime={onTime} theater={theater} onTheater={() => setTheater(t => !t)} />
            : v.status === 'failed' ? <div className="player holding"><h2>This video could not be processed</h2><p>{v.error}</p>{v.mine && <div className="row"><Button kind="primary" onClick={async () => { try { await api('POST', `/api/videos/${id}/retry`); reload() } catch (e) { oops(e) } }}>Try again</Button><Button onClick={() => open('delete')}>Delete</Button></div>}</div>
              : <div className="player holding" role="status"><span className="progress"><i style={{ width: `${Math.max(4, v.progress * 100)}%` }} /></span><h2>{v.status === 'recording' ? 'Still recording' : v.edited || v.version > 1 ? 'Applying your edits' : 'Finishing your video'}</h2><p>{v.status === 'recording' ? 'This page will update when it is done.' : 'You can share the link already. It will play as soon as this is done.'}</p></div>}
        </div>
        {v.status === 'ready' && <Reactions v={v} player={player} setData={setData} onComment={() => { setSide(true); setTab('activity'); setTimeout(() => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus(), 50) }} />}
        <div className="about">
          <EditableTitle v={v} save={save} />
          <p className="byline"><Avatar person={v.owner} size={28} /><b>{v.owner.name}</b><span>{ago(v.createdAt)}</span>{v.views >= 0 && <span>{plural(v.views, 'view')}</span>}</p>
          <Description v={v} save={save} />
          <Tags v={v} save={save} />
          <Chapters v={v} save={save} seek={seek} now={now} player={player} />
        </div>
      </div>
      {side ? <aside className="side">
        <div className="tabs" role="tablist" aria-label="Video details">{tabs.map(([k, l]) => <button type="button" role="tab" aria-selected={tab === k} key={k} onClick={() => setTab(k)}>{l}</button>)}<IconButton label="Hide panel" onClick={() => setSide(false)}><PanelRightClose size={18} /></IconButton></div>
        <div className="side-body" role="tabpanel">
          {tab === 'activity' && <Activity v={v} player={player} seek={seek} setData={setData} />}
          {tab === 'transcript' && <TranscriptTab v={v} now={now} seek={seek} setData={setData} reload={reload} />}
          {tab === 'insights' && v.mine && <Insights v={v} />}
          {tab === 'settings' && v.mine && <VideoSettingsTab v={v} save={save} player={player} reload={reload} />}
        </div>
      </aside> : <IconButton label="Show panel" className="side-open" onClick={() => setSide(true)}><PanelRightOpen size={18} /></IconButton>}
      {dialog === 'share' && <ShareDialog id={id} at={player.current?.time() ?? 0} onClose={() => open(null)} onChange={n => setData(n)} />}
      {dialog === 'retitle' && <Prompt title="Rename video" label="Title" value={v.title} yes="Save" onClose={() => open(null)} onYes={title => save({ title })} />}
      {dialog === 'delete' && <Confirm danger title="Delete this video for good?" yes="Delete for good" text="The video, its comments and its link will be gone. This cannot be undone." onClose={() => open(null)} onYes={async () => { try { await api('DELETE', `/api/videos/${id}`); toast('Deleted'); nav('/library') } catch (e) { oops(e) } }} />}
    </div>
  )
}

function AskEmail({ id, onDone }: { id: string; onDone: () => void }) {
  const [e, set] = useState('')
  return <main className="auth-solo"><section className="auth-card"><h1>Who is watching?</h1><p>The owner would like to know who has seen this video. You can skip this.</p>
    <form className="auth-form" onSubmit={async x => { x.preventDefault(); try { await api('POST', `/api/videos/${id}/unlock`, { email: e }); onDone() } catch (y) { oops(y) } }}><label className="field"><span>Email</span><input type="email" required autoFocus value={e} onChange={x => set(x.target.value)} /></label><Button kind="primary" type="submit">Watch video</Button><Button kind="ghost" onClick={onDone}>Skip</Button></form></section></main>
}
type Save = (b: object) => Promise<boolean>
type SetData = (f: VideoDetail | ((d: VideoDetail) => VideoDetail)) => void

function EditableTitle({ v, save }: { v: VideoDetail; save: Save }) {
  const [edit, set] = useState<string | null>(null)
  if (!v.mine) return <h1>{v.title}</h1>
  const done = () => { if (edit !== null && edit.trim() && edit.trim() !== v.title) save({ title: edit }); set(null) }
  return edit === null ? <h1><button type="button" title="Click to rename" onClick={() => set(v.title)}>{v.title}<Pencil size={16} /></button></h1>
    : <input className="title-input" autoFocus value={edit} maxLength={200} aria-label="Title" onChange={e => set(e.target.value)} onBlur={done} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') set(null) }} />
}
/** Links in descriptions become clickable; everything else stays plain text. */
const linked = (s: string) => s.split(/(https?:\/\/[^\s<]+)/g).map((x, i) => i % 2 ? <a key={i} href={x} target="_blank" rel="noopener noreferrer">{x}</a> : x)
function Description({ v, save }: { v: VideoDetail; save: Save }) {
  const [edit, set] = useState<string | null>(null)
  if (edit !== null) return <div className="desc-edit"><textarea autoFocus rows={4} value={edit} aria-label="Description" onChange={e => set(e.target.value)} /><div className="row"><Button kind="primary" onClick={async () => { if (await save({ description: edit })) set(null) }}>Save</Button><Button onClick={() => set(null)}>Cancel</Button></div></div>
  return v.description ? <p className="desc">{linked(v.description)}{v.mine && <button type="button" className="link" onClick={() => set(v.description)}>Edit</button>}</p> : v.mine ? <button type="button" className="add-line" onClick={() => set('')}><Plus size={15} />Add a description</button> : null
}
function Tags({ v, save }: { v: VideoDetail; save: Save }) {
  const [t, set] = useState<string | null>(null)
  if (!v.mine && !v.tags.length) return null
  return <div className="tags">{v.tags.map(x => <span key={x}>#{x}{v.mine && <button type="button" aria-label={`Remove tag ${x}`} onClick={() => save({ tags: v.tags.filter(y => y !== x) })}><X size={12} /></button>}</span>)}
    {v.mine && (t === null ? <button type="button" className="add-line" onClick={() => set('')}><Plus size={15} />Add a tag</button> : <input autoFocus value={t} maxLength={30} aria-label="New tag" placeholder="Tag" onChange={e => set(e.target.value)} onBlur={() => set(null)} onKeyDown={async e => { if (e.key === 'Escape') set(null); if (e.key === 'Enter' && t.trim()) { set(''); await save({ tags: [...v.tags, t] }) } }} />)}</div>
}
function Chapters({ v, save, seek, now, player }: { v: VideoDetail; save: Save; seek: (t: number) => void; now: number; player: React.RefObject<PlayerHandle | null> }) {
  const [add, set] = useState<{ t: number; title: string } | null>(null), current = v.chapters.findLastIndex(c => c.t <= now)
  if (!v.mine && !v.chapters.length) return null
  return <section className="chapters">{!!v.chapters.length && <h2>Chapters</h2>}
    <ol>{v.chapters.map((c, i) => <li key={c.t + c.title} className={i === current && now > 0 ? 'now' : ''}><button type="button" onClick={() => seek(c.t)}><b>{clock(c.t)}</b>{c.title}</button>{v.mine && <IconButton label={`Remove chapter ${c.title}`} onClick={() => save({ chapters: v.chapters.filter(x => x !== c) })}><X size={14} /></IconButton>}</li>)}</ol>
    {v.mine && v.status === 'ready' && (add ? <form className="copy-row" onSubmit={async e => { e.preventDefault(); if (add.title.trim() && await save({ chapters: [...v.chapters, add] })) set(null) }}><span className="stamp">{clock(add.t)}</span><input autoFocus placeholder="Chapter title" aria-label="Chapter title" value={add.title} onChange={e => set({ ...add, title: e.target.value })} onKeyDown={e => { if (e.key === 'Escape') set(null) }} /><Button type="submit" disabled={!add.title.trim()}>Add</Button></form>
      : <button type="button" className="add-line" onClick={() => set({ t: Math.floor(player.current?.time() ?? 0), title: '' })}><Plus size={15} />Add a chapter at {clock(now)}</button>)}</section>
}

function useGuest() {
  const { boot } = useApp(), [name, set] = useState(() => localStorage.getItem('ideoz.guest') ?? '')
  return { needs: !boot.user && !name, name, user: boot.user, setName: (n: string) => { localStorage.setItem('ideoz.guest', n); set(n) } }
}
function Reactions({ v, player, setData, onComment }: { v: VideoDetail; player: React.RefObject<PlayerHandle | null>; setData: SetData; onComment: () => void }) {
  const guest = useGuest(), [pop, setPop] = useState('')
  const react = async (emoji: string) => { setPop(emoji); setTimeout(() => setPop(''), 500); try { const list = await api<Reaction[]>('POST', `/api/videos/${v.id}/reactions`, { emoji, t: player.current?.time() ?? 0, name: guest.name }); setData(d => ({ ...d, reactionList: list })) } catch (e) { oops(e) } }
  if (!v.settings.reactions && !v.settings.comments) return null
  return <div className="react-bar">{v.settings.reactions && EMOJIS.map(e => <button type="button" key={e} className={pop === e ? 'pop' : ''} aria-label={`React ${e}`} onClick={() => react(e)}>{e}</button>)}{v.settings.comments && <Button icon={<MessageCircle size={16} />} onClick={onComment}>Comment</Button>}</div>
}

function Activity({ v, player, seek, setData }: { v: VideoDetail; player: React.RefObject<PlayerHandle | null>; seek: (t: number) => void; setData: SetData }) {
  const [reply, setReply] = useState<string | null>(null), [edit, setEdit] = useState<{ id: string; body: string } | null>(null)
  const apply = (list: Comment[]) => setData(d => ({ ...d, commentList: list }))
  const top = v.commentList.filter(c => !c.parentId), kids = (id: string) => v.commentList.filter(c => c.parentId === id)
  const counts = useMemo(() => { const m = new Map<string, Reaction[]>(); for (const r of v.reactionList) m.set(r.emoji, [...m.get(r.emoji) ?? [], r]); return [...m] }, [v.reactionList])
  const one = (c: Comment) => (
    <li key={c.id} className="comment"><Avatar person={{ name: c.author, avatar: c.avatar }} size={30} /><div>
      <p className="who"><b>{c.author}</b><small>{ago(c.createdAt)}{c.edited && ', edited'}</small></p>
      {edit?.id === c.id ? <form onSubmit={async e => { e.preventDefault(); try { apply(await api('PATCH', `/api/comments/${c.id}`, { body: edit.body })); setEdit(null) } catch (x) { oops(x) } }}><textarea autoFocus rows={2} value={edit.body} aria-label="Edit comment" onChange={e => setEdit({ ...edit, body: e.target.value })} /><div className="row"><Button kind="primary" type="submit">Save</Button><Button onClick={() => setEdit(null)}>Cancel</Button></div></form>
        : <p className="said">{c.t !== null && <button type="button" className="stamp" onClick={() => seek(c.t!)}>{clock(c.t)}</button>}{linked(c.body)}</p>}
      <p className="acts">{v.settings.comments && <button type="button" onClick={() => setReply(reply === (c.parentId ?? c.id) ? null : c.parentId ?? c.id)}>Reply</button>}{c.mine && <button type="button" onClick={() => setEdit({ id: c.id, body: c.body })}>Edit</button>}{(c.mine || v.mine) && <button type="button" onClick={async () => { try { apply(await api('DELETE', `/api/comments/${c.id}`)) } catch (x) { oops(x) } }}>Delete</button>}</p>
    </div></li>)
  return <>
    {!!counts.length && <p className="tally-row">{counts.map(([e, l]) => <span key={e} title={[...new Set(l.map(r => r.author))].join(', ')}>{e} {l.length}</span>)}</p>}
    {!top.length && <div className="quiet-note"><b>No comments yet</b><p>{v.settings.comments ? 'Comments are pinned to the moment you leave them.' : 'Comments are turned off for this video.'}</p></div>}
    <ul className="comments">{top.map(c => <li key={c.id} className="thread"><ul>{one(c)}{kids(c.id).map(one)}</ul>{reply === c.id && <Composer v={v} parentId={c.id} onDone={l => { apply(l); setReply(null) }} />}</li>)}</ul>
    {v.settings.comments && v.status === 'ready' && <Composer v={v} player={player} onDone={apply} />}
  </>
}
function Composer({ v, player, parentId, onDone }: { v: VideoDetail; player?: React.RefObject<PlayerHandle | null>; parentId?: string; onDone: (l: Comment[]) => void }) {
  const guest = useGuest(), [body, set] = useState(''), [t, setT] = useState<number | null>(null), [pin, setPin] = useState(true), [name, setName] = useState(''), [busy, wait] = useState(false)
  // The time is taken when you start typing, not when you press send.
  const send = async () => {
    if (!body.trim() || busy) return
    if (guest.needs && !name.trim()) return void toast('Enter your name first.', { bad: true })
    wait(true)
    try { onDone(await api('POST', `/api/videos/${v.id}/comments`, { body, parentId, name: guest.name || name, t: pin && !parentId ? t ?? player?.current?.time() ?? null : null })); if (guest.needs) guest.setName(name.trim()); set(''); setT(null) } catch (e) { oops(e) } finally { wait(false) }
  }
  return (
    <form className={`composer ${parentId ? 'reply' : ''}`} onSubmit={e => { e.preventDefault(); send() }}>
      {guest.needs && <input placeholder="Your name" aria-label="Your name" maxLength={60} value={name} onChange={e => setName(e.target.value)} />}
      <textarea rows={2} autoFocus={!!parentId} placeholder={parentId ? 'Write a reply' : 'Leave a comment'} aria-label={parentId ? 'Reply' : 'Comment'} value={body} maxLength={4000} onFocus={() => { if (!body) { setT(player?.current?.time() ?? null) } }}
        onChange={e => { if (!body) setT(player?.current?.time() ?? null); set(e.target.value) }} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
      <div className="row">{!parentId && <label className="check"><input type="checkbox" checked={pin} onChange={e => setPin(e.target.checked)} />At {clock(t ?? player?.current?.time() ?? 0)}</label>}<span className="gap" /><Button kind="primary" type="submit" icon={<Send size={15} />} disabled={!body.trim() || busy}>{parentId ? 'Reply' : 'Send'}</Button></div>
    </form>
  )
}

function TranscriptTab({ v, now, seek, setData, reload }: { v: VideoDetail; now: number; seek: (t: number) => void; setData: SetData; reload: () => void }) {
  const { boot } = useApp(), [q, setQ] = useState(''), [edit, setEdit] = useState<{ i: number; text: string } | null>(null), list = v.transcript.segments, at = list.findIndex(s => now >= s.start && now < s.end), box = useRef<HTMLOListElement>(null)
  useEffect(() => { if (at >= 0 && !q && !edit) { const el = box.current?.children[at] as HTMLElement | undefined, p = el?.closest('.side-body'); if (el && p) { const r = el.getBoundingClientRect(), b = p.getBoundingClientRect(); if (r.top < b.top + 60 || r.bottom > b.bottom - 40) p.scrollBy({ top: r.top - b.top - b.height / 3, behavior: 'smooth' }) } } }, [at])
  const again = async () => { try { await api('POST', `/api/videos/${v.id}/transcribe`); reload() } catch (e) { oops(e) } }
  if (!list.length) return <div className="quiet-note">{['queued', 'running'].includes(v.transcript.status) ? <><b>Writing the transcript…</b><p>This page updates by itself when it is done.</p></>
    : v.transcript.status === 'failed' ? <><b>The transcript failed</b><p>{v.transcript.error}</p>{v.mine && <Button onClick={again}>Try again</Button>}</>
      : v.transcript.status === 'ready' ? <><b>No speech found</b><p>Nobody seems to be talking in this video.</p></>
        : <><b>No transcript</b><p>{!v.mine ? 'This video does not have one.' : boot.speech === 'ready' ? 'Make one now. It takes a fraction of the video’s length.' : 'Turn on transcripts once in Settings and every new video gets one, made on your own computer.'}</p>{v.mine && (boot.speech === 'ready' ? <Button kind="primary" onClick={again}>Make transcript</Button> : <Link className="btn primary" to="/settings#transcripts">Open settings</Link>)}</>}</div>
  const shown = list.map((s, i) => ({ s, i })).filter(x => !q || x.s.text.toLowerCase().includes(q.toLowerCase()))
  const mark = (s: string) => { const k = q ? s.toLowerCase().indexOf(q.toLowerCase()) : -1; return k < 0 ? s : <>{s.slice(0, k)}<mark>{s.slice(k, k + q.length)}</mark>{s.slice(k + q.length)}</> }
  return <>
    <div className="script-top"><label><Search size={15} /><input placeholder="Search" aria-label="Search transcript" value={q} onChange={e => setQ(e.target.value)} /></label>
      <IconButton label="Copy transcript" onClick={async () => toast(await copyText(list.map(s => `${clock(s.start)}  ${s.text}`).join('\n')) ? 'Transcript copied' : 'Copying was blocked')}><Copy size={16} /></IconButton><a className="icon-btn" aria-label="Download captions (.srt)" data-tip="Download captions (.srt)" href={`/api/videos/${v.id}/captions.srt`}><FileText size={16} /></a></div>
    <ol className="script" ref={box}>{shown.map(({ s, i }) => <li key={i} className={i === at ? 'now' : ''}>{edit?.i === i ? <form onSubmit={async e => { e.preventDefault(); try { const segs = await api<Segment[]>('PATCH', `/api/videos/${v.id}/transcript`, { index: i, text: edit.text }); setData(d => ({ ...d, transcript: { ...d.transcript, segments: segs } })); setEdit(null) } catch (x) { oops(x) } }}><textarea autoFocus rows={2} value={edit.text} aria-label="Correct this line" onChange={e => setEdit({ i, text: e.target.value })} /><div className="row"><Button kind="primary" type="submit">Save</Button><Button onClick={() => setEdit(null)}>Cancel</Button></div></form>
      : <><button type="button" onClick={() => seek(s.start)}><b>{clock(s.start)}</b><span>{mark(s.text)}</span></button>{v.mine && <IconButton label="Correct this line" onClick={() => setEdit({ i, text: s.text })}><Pencil size={14} /></IconButton>}</>}</li>)}</ol>
    {!shown.length && <p className="note">Nothing matches “{q}”.</p>}
  </>
}

interface Stats { views: number; viewers: number; completion: number; ctaClicks: number; comments: number; reactions: { emoji: string; n: number }[]; retention: number[]; people: { id: string; name: string; email: string | null; avatar: string | null; at: number; watched: number; cta: boolean }[] }
function Insights({ v }: { v: VideoDetail }) {
  const { data: d, loading } = useData<Stats>(`/api/videos/${v.id}/insights`), [hover, set] = useState<number | null>(null)
  if (loading || !d) return <Spinner />
  const pct = (n: number) => `${Math.round(n * 100)}%`, W = 300, H = 90
  const pts = d.retention.map((r, i) => `${(i / 99 * W).toFixed(1)},${(H - r * (H - 6)).toFixed(1)}`).join(' ')
  return <div className="insights">
    <dl><div><dt>Views</dt><dd>{d.views}</dd></div><div><dt>Viewers</dt><dd>{d.viewers}</dd></div><div><dt>Watched on average</dt><dd>{pct(d.completion)}</dd></div>{v.cta && <div><dt>Button clicks</dt><dd>{d.ctaClicks}</dd></div>}</dl>
    {!d.views ? <div className="quiet-note"><b>No views yet</b><p>A view counts after five seconds of watching. Your own do not count.</p></div> : <>
      <h3>How far people watch</h3>
      <figure onPointerMove={e => { const r = e.currentTarget.getBoundingClientRect(); set(Math.min(99, Math.max(0, Math.round((e.clientX - r.left) / r.width * 99)))) }} onPointerLeave={() => set(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Share of viewers still watching, from ${pct(d.retention[0])} at the start to ${pct(d.retention[99])} at the end`}><polygon points={`0,${H} ${pts} ${W},${H}`} /><polyline points={pts} />{hover !== null && <line x1={hover / 99 * W} x2={hover / 99 * W} y1={0} y2={H} />}</svg>
        <figcaption>{hover === null ? <><span>0:00</span><span>{clock(v.duration)}</span></> : <span><b>{pct(d.retention[hover])}</b> of viewers at {clock(hover / 99 * v.duration)}</span>}</figcaption>
      </figure>
      <h3>Who watched</h3>
      <ul className="viewers">{d.people.map(p => <li key={p.id}><Avatar person={p} size={30} /><span><b>{p.name}</b><small>{p.email && `${p.email}, `}{ago(p.at)}{p.cta && ', clicked the button'}</small></span><i title={`Watched ${pct(p.watched)}`}><b style={{ width: pct(p.watched) }} /></i><em>{pct(p.watched)}</em></li>)}</ul></>}
  </div>
}

function VideoSettingsTab({ v, save, player, reload }: { v: VideoDetail; save: Save; player: React.RefObject<PlayerHandle | null>; reload: () => void }) {
  const s = v.settings, set = (b: Partial<VideoSettings>) => save({ settings: b }), pick = useRef<HTMLInputElement>(null), { refresh } = useApp()
  const thumb = async (url: string, body?: Blob) => { try { await api('PUT', url, body); toast('Thumbnail updated'); reload() } catch (e) { oops(e) } }
  return <div className="settings-tab">
    <h3>For viewers</h3>
    <Switch label="Comments" on={s.comments} onChange={comments => set({ comments })} />
    <Switch label="Emoji reactions" on={s.reactions} onChange={reactions => set({ reactions })} />
    <Switch label="Transcript and captions" on={s.transcript} onChange={transcript => set({ transcript })} />
    <Switch label="Downloads" on={s.downloads} onChange={downloads => set({ downloads })} />
    <Switch label="Show the view count" on={s.showViews} onChange={showViews => set({ showViews })} />
    <div className="setting"><b>Suggested speed</b><select value={s.speed} aria-label="Suggested speed" onChange={e => set({ speed: +e.target.value })}>{SPEEDS.map(x => <option key={x} value={x}>{x}×</option>)}</select></div>
    <div className="setting"><b>Ask viewers for their email</b><select value={s.emailGate} aria-label="Ask viewers for their email" onChange={e => set({ emailGate: e.target.value as any })}><option value="none">No</option><option value="ask">Ask, can skip</option><option value="require">Required</option></select></div>
    <h3>For you</h3>
    <Switch label="Notify me about activity" hint="Views, comments and reactions" on={s.notify} onChange={notify => set({ notify })} />
    <Button onClick={async () => { try { await api('PATCH', '/api/me', { defaults: s, defaultPrivacy: v.privacy }); await refresh(); toast('New videos will start with these settings') } catch (e) { oops(e) } }}>Use these for new videos</Button>
    <h3>Button over the video</h3><CtaForm v={v} save={save} />
    <h3>Thumbnail</h3>
    <div className="row wrap"><Button onClick={() => thumb(`/api/videos/${v.id}/thumbnail?t=${player.current?.time() ?? 0}`)}>Use the current frame</Button><Button icon={<ImagePlus size={16} />} onClick={() => pick.current!.click()}>Upload a picture</Button><input ref={pick} type="file" accept="image/*" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) thumb(`/api/videos/${v.id}/thumbnail`, f) }} /></div>
  </div>
}
const CTA_COLORS = ['#0a7a5c', '#2a6fb0', '#c8371f', '#8a5a00', '#101a17']
function CtaForm({ v, save }: { v: VideoDetail; save: Save }) {
  const [c, set] = useState(v.cta ?? { label: '', url: '', color: CTA_COLORS[0], when: 'always' as 'always' | 'end' })
  return <form className="cta-form" onSubmit={async e => { e.preventDefault(); if (await save({ cta: c })) toast('Button saved') }}>
    <label className="field"><span>Text</span><input required maxLength={40} placeholder="Book a call" value={c.label} onChange={e => set({ ...c, label: e.target.value })} /></label>
    <label className="field"><span>Link</span><input required placeholder="https://" value={c.url} onChange={e => set({ ...c, url: e.target.value })} /></label>
    <div className="dots" role="radiogroup" aria-label="Colour">{CTA_COLORS.map(x => <button type="button" role="radio" aria-checked={c.color === x} aria-label={x} key={x} style={{ background: x }} onClick={() => set({ ...c, color: x })} />)}</div>
    <Choice label="When to show it" value={c.when} onChange={when => set({ ...c, when })} options={[{ value: 'always', label: 'Whole video' }, { value: 'end', label: 'At the end' }]} />
    <div className="row"><Button type="submit" kind="primary">Save button</Button>{v.cta && <Button kind="ghost" onClick={async () => { if (await save({ cta: null })) { set({ ...c, label: '', url: '' }); toast('Button removed') } }}>Remove</Button>}</div>
  </form>
}
