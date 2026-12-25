import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type PointerEvent as RPointer, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link, useNavigate } from 'react-router'
import {
  AppWindow, ArrowLeft, Camera, CameraOff, Check, ChevronDown, CornerDownLeft, Download, EyeOff, Image, Maximize, Mic, MicOff, Monitor, MonitorPlay,
  NotebookPen, PartyPopper, Pause, PenLine, PictureInPicture2, Play, Rewind, RotateCcw, Settings2, Sparkles, Square, Trash2, Video, X,
} from 'lucide-react'
import { clock } from '../../../shared/format'
import { copyLink, useApp, useTitle } from '../lib'
import { Button, Choice, Confirm, IconButton, Logo, Menu, Modal, Switch } from '../ui/kit'
import { Recorder, supported, type DeviceState, type RecorderState, type Surface } from '../recorder/recorder'
import { BACKDROPS, FILTERS, bubbleRect, type Box, type FilterName } from '../recorder/scene'

const SURFACES: Record<Surface, { label: string; icon: ReactNode }> = {
  monitor: { label: 'Full screen', icon: <Monitor size={18} /> }, window: { label: 'Window', icon: <AppWindow size={18} /> },
  browser: { label: 'Browser tab', icon: <MonitorPlay size={18} /> }, backdrop: { label: 'Backdrop', icon: <Image size={18} /> },
}
const TROUBLE: Partial<Record<DeviceState, string>> = { denied: 'Blocked', missing: 'Not found', busy: 'In use elsewhere' }

/** Timers that belong to whichever window the element is in: the floating window keeps full speed when this tab is hidden. */
function useTick(ref: React.RefObject<HTMLElement | null>, fn: () => void, ms: number) {
  const f = useRef(fn); f.current = fn
  useEffect(() => { const w = ref.current?.ownerDocument.defaultView ?? window, t = w.setInterval(() => f.current(), ms); f.current(); return () => w.clearInterval(t) }, [ms])
}
function Timer({ rec }: { rec: Recorder }) {
  const ref = useRef<HTMLElement>(null)
  useTick(ref, () => { if (ref.current) ref.current.textContent = clock(rec.kept()) }, 200)
  return <time ref={ref as any}>0:00</time>
}
function Level({ rec }: { rec: Recorder }) {
  const ref = useRef<HTMLElement>(null), v = useRef(0)
  useTick(ref, () => { v.current = Math.max(rec.level(), v.current * 0.82); if (ref.current) ref.current.style.transform = `scaleX(${v.current.toFixed(3)})` }, 50)
  return <i className="level" ref={ref as any} />
}
function Live({ stream, className, style }: { stream: MediaStream | null; className?: string; style?: React.CSSProperties }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => { const v = ref.current!; v.srcObject = stream; if (stream) v.play().catch(() => {}); return () => { v.srcObject = null } }, [stream])
  return <video ref={ref} className={className} style={style} muted playsInline autoPlay />
}

export default function Record() {
  const { boot } = useApp(), [rec, setRec] = useState<Recorder | null>(null)
  useTitle('Record')
  useEffect(() => { const r = new Recorder(boot.user!.name); setRec(r); (window as any).__recorder = r; return () => r.dispose() }, [])
  return rec && <Studio rec={rec} />
}

function Studio({ rec }: { rec: Recorder }) {
  const s = useSyncExternalStore(rec.subscribe, rec.snapshot), nav = useNavigate()
  const [panel, setPanel] = useState<'main' | 'settings' | 'effects' | 'notes' | 'backdrop'>('main'), [leave, setLeave] = useState(false)
  const setup = s.phase === 'setup' || s.phase === 'picking', live = ['recording', 'paused', 'rewind'].includes(s.phase), on = live || s.phase === 'countdown'
  useKeys(rec, [window, s.pip])
  useEffect(() => { if (s.phase === 'done' && s.doneId) { const id = s.doneId; copyLink(id); nav(`/share/${id}?new=1`, { replace: true }) } }, [s.phase])
  useEffect(() => { if (s.phase !== 'setup') setPanel('main') }, [s.phase])
  return (
    <div className={`studio ${setup ? 'is-setup' : 'is-on'}`}>
      <header>
        <Link to="/library" onClick={e => { if (rec.active) { e.preventDefault(); setLeave(true) } }} className="back"><ArrowLeft size={18} /><Logo /></Link>
        {live && <span className={`tally ${s.phase}`}><i />{s.phase === 'recording' ? 'Recording' : 'Paused'}</span>}
        {s.stalled && <span className="tally warn">Connection lost. Keep going, it will catch up.</span>}
      </header>
      {on && <Bar rec={rec} s={s} />}
      <Stage rec={rec} s={s} />
      {setup && (!supported.screen() ? <aside className="panel"><h2>Recording needs Chrome or Edge on a computer</h2><p>You can still watch and share videos here.</p><Link className="btn primary" to="/library">Go to your library</Link></aside>
        : panel === 'main' ? <Main rec={rec} s={s} open={setPanel} /> : <aside className="panel"><button type="button" className="panel-back" onClick={() => setPanel('main')}><ArrowLeft size={17} />Back</button>
          {panel === 'settings' ? <SettingsPanel rec={rec} s={s} /> : panel === 'effects' ? <Effects rec={rec} s={s} /> : panel === 'notes' ? <NotesPanel rec={rec} s={s} /> : <BackdropPanel rec={rec} s={s} />}</aside>)}
      {on && s.prefs.notes.trim() && !s.pip && <aside className="panel slim"><h2>Your notes</h2><p className="note">Only you can see these.</p><Teleprompter rec={rec} s={s} /></aside>}
      {s.phase === 'rewind' && s.rewind && <RewindDialog rec={rec} s={s} />}
      {s.confirm && <Confirm danger title={s.confirm === 'restart' ? 'Start over?' : 'Delete this recording?'} yes={s.confirm === 'restart' ? 'Start over' : 'Delete'} text={s.confirm === 'restart' ? 'Everything recorded so far is thrown away, then the countdown begins again.' : 'It has not been saved to your library and cannot be brought back.'} onClose={() => rec.dismiss()} onYes={() => s.confirm === 'restart' ? rec.restart() : rec.discard()} />}
      {leave && <Confirm title="Finish this recording first?" yes="Finish and save" text="You are still recording. Finish to save it to your library." onClose={() => setLeave(false)} onYes={() => rec.stop()} />}
      {(s.phase === 'saving' || s.phase === 'failed') && <Saving rec={rec} s={s} />}
      {(s.notice || (s.error && s.phase !== 'failed')) && <div className="studio-note" role="alert">{s.error ?? s.notice}<IconButton label="Dismiss" onClick={() => rec.clearNotice()}><X size={16} /></IconButton></div>}
      {s.pip && createPortal(<Floating rec={rec} s={s} />, s.pip.document.body)}
    </div>
  )
}

function useKeys(rec: Recorder, wins: (Window | null)[]) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return
      const run = ({
        KeyL: () => rec.state.phase === 'setup' ? rec.start() : rec.stop(), KeyS: () => rec.toggle(), KeyP: () => rec.toggle(), KeyC: () => rec.state.phase === 'countdown' ? rec.discard() : rec.ask('delete'),
        KeyR: () => rec.ask('restart'), KeyD: () => rec.live && rec.setTool('draw'), KeyM: () => rec.setPrefs({ micOn: !rec.state.prefs.micOn }), KeyB: () => rec.setPrefs({ cameraOn: !rec.state.prefs.cameraOn }),
      } as Record<string, () => unknown>)[e.code]
      if (run) { e.preventDefault(); run() }
    }
    const live = wins.filter(Boolean) as Window[]
    live.forEach(w => w.addEventListener('keydown', f)); return () => live.forEach(w => w.removeEventListener('keydown', f))
  }, wins)
}

/* ---------- setup panel ---------- */
function Main({ rec, s, open }: { rec: Recorder; s: RecorderState; open: (p: any) => void }) {
  const p = s.prefs, busy = s.phase === 'picking'
  const needsCam = p.mode === 'camera' && s.camera !== 'on'
  return (
    <aside className="panel">
      <div className="panel-top"><h2>New recording</h2><IconButton label="Recording settings" onClick={() => open('settings')}><Settings2 size={19} /></IconButton></div>
      <Choice label="What to record" value={p.mode} onChange={mode => rec.setPrefs({ mode, ...(mode === 'camera' && { cameraOn: true }) })} options={[
        { value: 'both', label: 'Screen + camera' }, { value: 'screen', label: 'Screen' }, { value: 'camera', label: 'Camera' }]} />
      {p.mode !== 'camera' && <Menu label="What part of the screen" className="line" align="start" button={<>{SURFACES[p.surface].icon}<span>{SURFACES[p.surface].label}</span><ChevronDown size={16} /></>}
        items={(Object.keys(SURFACES) as Surface[]).map(k => ({ label: SURFACES[k].label, icon: SURFACES[k].icon, checked: p.surface === k, run: () => { rec.setPrefs({ surface: k }); if (k === 'backdrop') open('backdrop') } }))} />}
      {p.mode !== 'screen' && <Device kind="Camera" on={p.cameraOn} state={s.camera} list={s.cameras} id={p.cameraId} icon={p.cameraOn ? <Video size={18} /> : <CameraOff size={18} />}
        onPick={cameraId => rec.setPrefs({ cameraId, cameraOn: true })} onToggle={() => s.camera === 'denied' || s.camera === 'busy' ? rec.syncCamera(true) : rec.setPrefs({ cameraOn: !p.cameraOn })} />}
      <Device kind="Microphone" on={p.micOn} state={s.mic} list={s.mics} id={p.micId} icon={p.micOn ? <Mic size={18} /> : <MicOff size={18} />} meter={s.mic === 'on' && <Level rec={rec} />}
        onPick={micId => rec.setPrefs({ micId, micOn: true })} onToggle={() => s.mic === 'denied' || s.mic === 'busy' ? rec.syncMic(true) : rec.setPrefs({ micOn: !p.micOn })} />
      {(s.camera === 'denied' && p.mode !== 'screen' && p.cameraOn || s.mic === 'denied' && p.micOn) && <p className="note warn">Your browser is blocking the {s.camera === 'denied' && p.cameraOn && p.mode !== 'screen' ? s.mic === 'denied' ? 'camera and microphone' : 'camera' : 'microphone'}. Click the icon at the left of the address bar, allow it, then press “Blocked” to try again.</p>}
      {!p.micOn && <p className="note warn">Your microphone is off. This video will not have your voice.</p>}
      <Button kind="rec" className="start" disabled={busy || needsCam} onClick={() => rec.start()}>{busy ? 'Choose what to share…' : needsCam ? 'Waiting for your camera' : 'Start recording'}</Button>
      <div className="extras">
        <button type="button" onClick={() => open('effects')} disabled={p.mode === 'screen'}><i><Sparkles size={18} /></i>Effects</button>
        <button type="button" onClick={() => open('notes')}><i className={p.notes.trim() ? 'has' : ''}><NotebookPen size={18} /></i>Notes</button>
        <button type="button" onClick={() => { rec.setPrefs({ surface: 'backdrop', ...(p.mode === 'camera' && { mode: 'both' }) }); open('backdrop') }}><i className={p.surface === 'backdrop' && p.mode !== 'camera' ? 'has' : ''}><Image size={18} /></i>Backdrop</button>
      </div>
    </aside>
  )
}
function Device({ kind, on, state, list, id, icon, meter, onPick, onToggle }: { kind: string; on: boolean; state: DeviceState; list: MediaDeviceInfo[]; id: string; icon: ReactNode; meter?: ReactNode; onPick: (id: string) => void; onToggle: () => void }) {
  const name = !on ? `No ${kind.toLowerCase()}` : (list.find(d => d.deviceId === id) ?? list[0])?.label.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)/i, '') || kind
  const bad = on && TROUBLE[state]
  return (
    <div className={`line device ${bad ? 'bad' : ''}`}>
      {meter}
      <Menu label={`Choose ${kind.toLowerCase()}`} align="start" button={<>{icon}<span>{name}</span></>} items={list.length ? list.map((d, i) => ({ label: d.label || `${kind} ${i + 1}`, checked: on && (d.deviceId === id || (!list.some(x => x.deviceId === id) && i === 0)), run: () => onPick(d.deviceId) })) : [{ label: `No ${kind.toLowerCase()} found`, run: () => {} }]} />
      <button type="button" className={`pill ${bad ? 'bad' : on ? 'on' : ''}`} aria-pressed={on} aria-label={`${kind} ${bad || (on ? 'on' : 'off')}`} onClick={onToggle}>{bad || (on ? state === 'starting' ? '…' : 'On' : 'Off')}</button>
    </div>
  )
}
function SettingsPanel({ rec, s }: { rec: Recorder; s: RecorderState }) {
  const p = s.prefs, set = rec.setPrefs.bind(rec)
  return <>
    <h2>Recording settings</h2>
    <div className="setting"><b>Quality</b><Choice label="Quality" value={p.quality} onChange={quality => set({ quality })} options={[{ value: 720, label: '720p' }, { value: 1080, label: '1080p' }, { value: 1440, label: '1440p' }]} /></div>
    <Switch label="Countdown" hint="3, 2, 1 before recording" on={p.countdown} onChange={countdown => set({ countdown })} />
    <Switch label="Computer audio" hint="Sound from the screen or tab you share" on={p.systemAudio} onChange={systemAudio => set({ systemAudio })} />
    <Switch label="Noise filter" hint="Quiets fans and background hum" on={p.noise} onChange={noise => set({ noise })} />
    <Switch label="Mirror camera" hint="Turn off if text behind you looks backwards" on={p.mirror} onChange={mirror => set({ mirror })} />
    <Switch label="Auto lighting" hint="Brightens you in a dim room" on={p.autoLight} onChange={autoLight => set({ autoLight })} />
    <Switch label="Show recording time" on={p.showTime} onChange={showTime => set({ showTime })} />
    <Switch label="Floating controls" hint={supported.floating() ? 'Stay on top of other apps. They show up in full-screen recordings, but not in window or tab recordings.' : 'Needs Chrome or Edge'} disabled={!supported.floating()} on={p.floating && supported.floating()} onChange={floating => set({ floating })} />
    <details className="keys"><summary>Keyboard shortcuts</summary><dl>
      {[['L', 'Start or finish'], ['S', 'Pause or resume'], ['R', 'Start over'], ['C', 'Delete recording'], ['D', 'Draw'], ['M', 'Microphone on or off'], ['B', 'Camera on or off']].map(([k, l]) => <div key={k}><dt><kbd>Alt</kbd><kbd>Shift</kbd><kbd>{k}</kbd></dt><dd>{l}</dd></div>)}
    </dl><small>They work while this tab or the floating controls are in focus.</small></details>
  </>
}
function Effects({ rec, s }: { rec: Recorder; s: RecorderState }) {
  const p = s.prefs
  return <>
    <h2>Camera effects</h2>
    <h3>Filter</h3>
    <div className="filters">{(Object.keys(FILTERS) as FilterName[]).map(k => <button type="button" key={k} aria-pressed={p.filter === k} onClick={() => rec.setPrefs({ filter: k })}><Live stream={rec.cameraStream} style={{ filter: FILTERS[k].css, scale: p.mirror ? '-1 1' : undefined }} />{FILTERS[k].label}</button>)}</div>
    <h3>Shape</h3><ShapePick rec={rec} s={s} />
    <h3>Size</h3><SizePick rec={rec} s={s} />
    <Switch label="Show my initials when the camera is off" on={p.avatar} onChange={avatar => rec.setPrefs({ avatar })} />
  </>
}
const ShapePick = ({ rec, s }: { rec: Recorder; s: RecorderState }) => <Choice label="Shape" value={s.prefs.shape} onChange={shape => rec.setPrefs({ shape })} options={(['circle', 'squircle', 'wide', 'tall'] as const).map(v => ({ value: v, title: { circle: 'Circle', squircle: 'Rounded square', wide: 'Landscape', tall: 'Portrait' }[v], label: <i className={`shape ${v}`} /> }))} />
const SizePick = ({ rec, s }: { rec: Recorder; s: RecorderState }) => <Choice label="Size" value={s.prefs.size} onChange={size => rec.setPrefs({ size })} options={[{ value: 's', label: 'S', title: 'Small' }, { value: 'm', label: 'M', title: 'Medium' }, { value: 'l', label: 'L', title: 'Large' }]} />
function NotesPanel({ rec, s }: { rec: Recorder; s: RecorderState }) {
  return <>
    <h2>Speaker notes</h2><p className="note">Shown to you while recording, in the floating controls or beside the preview. They stay out of window and tab recordings.</p>
    <textarea rows={11} autoFocus value={s.prefs.notes} placeholder={'What do you want to say?\n\n• Open with the problem\n• Show the fix\n• Ask for feedback by Friday'} aria-label="Speaker notes" onChange={e => rec.setPrefs({ notes: e.target.value })} />
    <div className="setting"><b>Scroll speed</b><input type="range" min={1} max={8} value={s.prefs.notesSpeed} aria-label="Scroll speed" onChange={e => rec.setPrefs({ notesSpeed: +e.target.value })} /></div>
    {s.prefs.notes && <Button kind="ghost" onClick={() => rec.setPrefs({ notes: '' })}>Clear notes</Button>}
  </>
}
function BackdropPanel({ rec, s }: { rec: Recorder; s: RecorderState }) {
  const b = s.prefs.backdrop, set = (x: object) => rec.setPrefs({ backdrop: { ...b, ...x }, surface: 'backdrop' })
  return <>
    <h2>Backdrop</h2><p className="note">Record on a designed background instead of your screen. Good for intros and updates.</p>
    <div className="swatches" role="radiogroup" aria-label="Background">{BACKDROPS.map(d => <button type="button" role="radio" aria-checked={b.id === d.id} aria-label={d.name} title={d.name} key={d.id} style={{ background: `linear-gradient(140deg, ${d.colors.join(',')})` }} onClick={() => set({ id: d.id })}>{b.id === d.id && <Check size={18} color={d.ink} />}</button>)}</div>
    <label className="field"><span>Title</span><input value={b.title} maxLength={90} onChange={e => set({ title: e.target.value })} /></label>
    <label className="field"><span>Text</span><textarea rows={4} maxLength={400} value={b.body} placeholder={'• Project kickoff\n• Hiring sprint'} onChange={e => set({ body: e.target.value })} /></label>
  </>
}

/* ---------- the picture ---------- */
function Stage({ rec, s }: { rec: Recorder; s: RecorderState }) {
  const box = useRef<HTMLDivElement>(null), picture = useCallback((el: HTMLDivElement | null) => { el?.append(rec.canvas) }, [rec]), { prefs: p } = s, [drag, setDrag] = useState<Box | null>(null), stroke = useRef<string | null>(null)
  const waiting = p.mode !== 'camera' && p.surface !== 'backdrop' && !s.captured
  const mirror = s.captured === 'monitor', [peek, setPeek] = useState(false)
  useEffect(() => { if (!s.captured) setPeek(false) }, [s.captured])
  const hidden = mirror && !peek && !['saving', 'failed'].includes(s.phase)
  const at = (e: { clientX: number; clientY: number }) => { const r = box.current!.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) } }
  const down = (e: RPointer) => {
    if (s.tool === 'none' || e.button) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const q = at(e)
    if (s.tool === 'draw') { stroke.current = crypto.randomUUID(); rec.stroke(stroke.current, q.x, q.y) } else setDrag({ id: crypto.randomUUID(), x: q.x, y: q.y, w: 0, h: 0 })
  }
  const move = (e: RPointer) => {
    if (stroke.current) for (const c of e.nativeEvent.getCoalescedEvents?.() ?? [e]) { const q = at(c); rec.stroke(stroke.current, q.x, q.y) }
    else if (drag) { const q = at(e); setDrag({ ...drag, w: q.x - drag.x, h: q.y - drag.y }) }
  }
  const up = () => {
    if (stroke.current) { rec.endStroke(stroke.current); stroke.current = null }
    if (drag) { const b = norm(drag); if (b.w > 0.01 && b.h > 0.01) rec.setBlurs([...s.blurs, b]); setDrag(null) }
  }
  return (
    <section className="stage" aria-label="Preview">
      <div ref={box} className={`frame tool-${s.tool}`} style={{ aspectRatio: `${s.width} / ${s.height}`, '--ratio': s.width / s.height } as any} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <div className="picture" ref={picture} />
        {waiting && <div className="waiting"><Monitor size={34} /><b>Your {p.surface === 'monitor' ? 'screen' : p.surface === 'window' ? 'window' : 'tab'} will appear here</b><span>You choose which one after pressing Start recording.</span></div>}
        {p.mode === 'camera' && !['on'].includes(s.camera) && <div className="waiting"><Camera size={34} /><b>{s.camera === 'starting' ? 'Starting your camera' : TROUBLE[s.camera] ? `Camera: ${TROUBLE[s.camera]!.toLowerCase()}` : 'Your camera is off'}</b></div>}
        {hidden && <div className="waiting on"><Monitor size={34} /><b>{s.phase === 'countdown' ? 'Get ready' : 'Your full screen is being recorded'}</b><span>Go to the app you want to show. This preview is off because it would repeat inside itself.</span><Button onClick={() => setPeek(true)}>Show preview anyway</Button></div>}
        {!hidden && s.blurs.map(b => <div key={b.id} className="blur-box" style={pct(b)}><button type="button" aria-label="Remove blur" onPointerDown={e => e.stopPropagation()} onClick={() => rec.setBlurs(s.blurs.filter(x => x.id !== b.id))}><X size={14} /></button></div>)}
        {drag && <div className="blur-box new" style={pct(norm(drag))} />}
        {!hidden && p.mode === 'both' && s.camera === 'on' && s.phase !== 'rewind' && <BubbleHandle rec={rec} s={s} at={at} />}
        {s.phase === 'countdown' && <div className="count" key={s.count} role="timer" aria-live="assertive">{s.count}</div>}
      </div>
    </section>
  )
}
const norm = (b: Box): Box => ({ ...b, x: Math.min(b.x, b.x + b.w), y: Math.min(b.y, b.y + b.h), w: Math.abs(b.w), h: Math.abs(b.h) })
const pct = (b: { x: number; y: number; w: number; h: number }) => ({ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` })

/** An invisible handle lying exactly over the camera bubble in the picture. */
function BubbleHandle({ rec, s, at }: { rec: Recorder; s: RecorderState; at: (e: any) => { x: number; y: number } }) {
  const grab = useRef<{ dx: number; dy: number } | null>(null), r = bubbleRect(s.prefs, s.width, s.height), W = s.width, H = s.height
  const c = { x: (r.x + r.w / 2) / W, y: (r.y + r.h / 2) / H }
  if (s.cameraFull) return <button type="button" className="exit-full" onClick={() => rec.toggleFull()}><Maximize size={16} />Back to bubble</button>
  const step = (e: React.KeyboardEvent) => { const d = ({ ArrowLeft: [-0.25, 0], ArrowRight: [0.25, 0], ArrowUp: [0, -0.25], ArrowDown: [0, 0.25] } as Record<string, number[]>)[e.key]; if (d) { e.preventDefault(); rec.moveBubble(Math.min(1, Math.max(0, s.prefs.bubble.x + d[0] * 2)), Math.min(1, Math.max(0, s.prefs.bubble.y + d[1] * 2)), true) } }
  return (
    <div className={`bubble-handle ${s.tool !== 'none' ? 'inert' : ''} ${r.y / H < 0.3 ? 'below' : ''}`} style={{ ...pct({ x: r.x / W, y: r.y / H, w: r.w / W, h: r.h / H }), borderRadius: s.prefs.shape === 'circle' ? '50%' : '24%' }} tabIndex={0} role="group" aria-label="Camera bubble. Use arrow keys to move it."
      onKeyDown={step} onDoubleClick={() => rec.toggleFull()}
      onPointerDown={e => { if ((e.target as HTMLElement).closest('.bubble-tools')) return; e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId); const q = at(e); grab.current = { dx: c.x - q.x, dy: c.y - q.y } }}
      onPointerMove={e => { if (grab.current) { const q = at(e); rec.moveBubble(q.x + grab.current.dx, q.y + grab.current.dy) } }}
      onPointerUp={e => { if (grab.current) { const q = at(e), g = grab.current; grab.current = null; rec.moveBubble(q.x + g.dx, q.y + g.dy, true) } }}>
      <div className="bubble-tools"><SizePick rec={rec} s={s} /><ShapePick rec={rec} s={s} /><IconButton label="Fill the screen" onClick={() => rec.toggleFull()}><Maximize size={16} /></IconButton><IconButton label="Turn camera off" onClick={() => rec.setPrefs({ cameraOn: false })}><CameraOff size={16} /></IconButton></div>
    </div>
  )
}

/* ---------- controls while recording ---------- */
const PENS = ['#f2452d', '#ffc247', '#19b37d', '#3d8bff', '#ffffff', '#101a17']
function Bar({ rec, s }: { rec: Recorder; s: RecorderState }) {
  const p = s.prefs, paused = s.phase === 'paused', wait = s.phase === 'countdown'
  return (
    <div className="bar" role="toolbar" aria-label="Recording controls">
      <IconButton className="stop" label="Finish recording" disabled={wait} onClick={() => rec.stop()}><Square size={18} fill="currentColor" /></IconButton>
      {p.showTime && <Timer rec={rec} />}
      <IconButton label={paused ? 'Resume' : 'Pause'} disabled={wait} onClick={() => rec.toggle()}>{paused ? <Play size={19} fill="currentColor" /> : <Pause size={19} fill="currentColor" />}</IconButton>
      <IconButton label="Rewind and redo" disabled={wait} onClick={() => rec.rewind()}><Rewind size={19} /></IconButton>
      <IconButton label="Start over" disabled={wait} onClick={() => rec.ask('restart')}><RotateCcw size={18} /></IconButton>
      <IconButton label={wait ? 'Cancel' : 'Delete recording'} onClick={() => wait ? rec.discard() : rec.ask('delete')}><Trash2 size={18} /></IconButton>
      <hr />
      <IconButton label={p.micOn ? 'Mute microphone' : 'Turn microphone on'} className={p.micOn ? '' : 'off'} onClick={() => rec.setPrefs({ micOn: !p.micOn })}>{p.micOn ? <Mic size={18} /> : <MicOff size={18} />}</IconButton>
      {p.mode === 'both' && <IconButton label={p.cameraOn ? 'Turn camera off' : 'Turn camera on'} className={p.cameraOn ? '' : 'off'} onClick={() => rec.setPrefs({ cameraOn: !p.cameraOn })}>{p.cameraOn ? <Video size={18} /> : <CameraOff size={18} />}</IconButton>}
      <hr />
      <IconButton label="Draw" aria-pressed={s.tool === 'draw'} onClick={() => rec.setTool('draw')}><PenLine size={18} /></IconButton>
      {s.tool === 'draw' && <div className="pens">{PENS.map(c => <button type="button" key={c} aria-label={`Pen colour ${c}`} aria-pressed={p.pen === c} style={{ background: c }} onClick={() => rec.setPrefs({ pen: c })} />)}</div>}
      {p.mode !== 'camera' && <IconButton label="Blur an area" aria-pressed={s.tool === 'blur'} onClick={() => rec.setTool('blur')}><EyeOff size={18} /></IconButton>}
      <IconButton label="Confetti" onClick={() => rec.confetti()}><PartyPopper size={18} /></IconButton>
      {supported.floating() && !s.pip && p.mode !== 'camera' && <IconButton label="Float on top of other apps" onClick={() => rec.openFloating()}><PictureInPicture2 size={18} /></IconButton>}
    </div>
  )
}

/** The always-on-top window. */
function Floating({ rec, s }: { rec: Recorder; s: RecorderState }) {
  const p = s.prefs, paused = s.phase === 'paused', live = s.phase === 'recording' || paused, ref = useRef<HTMLDivElement>(null)
  // In a full-screen recording this window is part of the picture, so it stays small and leaves your face to the bubble.
  const self = p.mode === 'both' && s.camera === 'on' && s.captured !== null && s.captured !== 'monitor'
  const notes = !!p.notes.trim()
  useEffect(() => { try { s.pip?.resizeTo(300, (self ? 170 : 0) + (notes ? 150 : 0) + 150) } catch { /* Needs a recent click; the window can be resized by hand. */ } }, [self, notes])
  if (s.phase === 'picking') return <div className="float mid"><b>Choose what to share</b><small>Pick it in the browser window, then press Share.</small></div>
  if (s.phase === 'countdown') return <div className="float mid"><strong key={s.count}>{s.count}</strong><Button onClick={() => rec.discard()}>Cancel</Button></div>
  if (s.phase === 'saving' || s.phase === 'failed') return <div className="float mid"><b>{s.phase === 'saving' ? 'Saving your video…' : 'Not saved yet. Open the Ideoz tab.'}</b></div>
  if (s.phase === 'rewind') return <div className="float mid"><b>Rewinding</b><small>Choose where to pick up in the Ideoz tab.</small></div>
  if (s.confirm) return <div className="float mid"><b>{s.confirm === 'restart' ? 'Start over?' : 'Delete this recording?'}</b><small>What you have so far will be lost.</small><div className="row"><Button onClick={() => rec.dismiss()}>Keep it</Button><Button kind="danger" onClick={() => s.confirm === 'restart' ? rec.restart() : rec.discard()}>{s.confirm === 'restart' ? 'Start over' : 'Delete'}</Button></div></div>
  const corner = (x: number, y: number, name: string) => <button type="button" aria-label={`Move bubble ${name}`} title={name} aria-pressed={p.bubble.x === x && p.bubble.y === y} onClick={() => rec.moveBubble(x, y, true)} />
  return (
    <div className="float" ref={ref}>
      {self && <div className={`self ${p.mirror ? 'flip' : ''}`}><Live stream={rec.cameraStream} /></div>}
      <div className="float-row">
        <IconButton className="stop" label="Finish recording" disabled={!live} onClick={() => rec.stop()}><Square size={16} fill="currentColor" /></IconButton>
        <span className={`dot ${s.phase}`} />{p.showTime && <Timer rec={rec} />}
        <IconButton label={paused ? 'Resume' : 'Pause'} onClick={() => rec.toggle()}>{paused ? <Play size={17} fill="currentColor" /> : <Pause size={17} fill="currentColor" />}</IconButton>
        <IconButton label="Rewind" onClick={() => { window.focus(); rec.rewind() }}><Rewind size={17} /></IconButton>
        <IconButton label="Start over" onClick={() => rec.ask('restart')}><RotateCcw size={16} /></IconButton>
        <IconButton label="Delete" onClick={() => rec.ask('delete')}><Trash2 size={16} /></IconButton>
      </div>
      <div className="float-row">
        <IconButton label={p.micOn ? 'Mute' : 'Unmute'} className={p.micOn ? '' : 'off'} onClick={() => rec.setPrefs({ micOn: !p.micOn })}>{p.micOn ? <Mic size={17} /> : <MicOff size={17} />}</IconButton>
        <span className="meter">{p.micOn && <Level rec={rec} />}</span>
        {p.mode === 'both' && <IconButton label={p.cameraOn ? 'Camera off' : 'Camera on'} className={p.cameraOn ? '' : 'off'} onClick={() => rec.setPrefs({ cameraOn: !p.cameraOn })}>{p.cameraOn ? <Video size={17} /> : <CameraOff size={17} />}</IconButton>}
        {p.mode === 'both' && p.cameraOn && <><div className="corners">{corner(0, 0, 'top left')}{corner(1, 0, 'top right')}{corner(0, 1, 'bottom left')}{corner(1, 1, 'bottom right')}</div>
          <IconButton label="Camera fills the screen" aria-pressed={s.cameraFull} onClick={() => rec.toggleFull()}><Maximize size={16} /></IconButton></>}
        <IconButton label="Confetti" onClick={() => rec.confetti()}><PartyPopper size={16} /></IconButton>
      </div>
      {s.stalled && <small className="float-warn">Connection lost. It will catch up.</small>}
      {notes && <Teleprompter rec={rec} s={s} />}
    </div>
  )
}
function Teleprompter({ rec, s }: { rec: Recorder; s: RecorderState }) {
  const box = useRef<HTMLDivElement>(null), [go, set] = useState(false), pos = useRef(0)
  useTick(box, () => { const b = box.current; if (!b || !go) return; if (Math.abs(pos.current - b.scrollTop) > 3) pos.current = b.scrollTop; pos.current += s.prefs.notesSpeed * 0.28; b.scrollTop = pos.current }, 33)
  return <div className="prompter"><div ref={box} className="prompter-text" tabIndex={0}>{s.prefs.notes}</div>
    <div className="row"><IconButton label={go ? 'Stop scrolling' : 'Scroll notes'} onClick={() => set(!go)}>{go ? <Pause size={15} /> : <Play size={15} />}</IconButton><input type="range" min={1} max={8} aria-label="Scroll speed" value={s.prefs.notesSpeed} onChange={e => rec.setPrefs({ notesSpeed: +e.target.value })} /></div></div>
}

function RewindDialog({ rec, s }: { rec: Recorder; s: RecorderState }) {
  const total = s.rewind!.length, kept = rec.kept(), video = useRef<HTMLVideoElement>(null), [at, setAt] = useState(kept), [now, setNow] = useState(kept), [playing, play] = useState(false)
  // The preview file still holds earlier rewinds; the slider only ever shows what is kept.
  const raw = (k: number) => { let t = k; for (const c of [...s.cuts].sort((a, b) => a.start - b.start)) if (t >= c.start) t += c.end - c.start; return Math.min(t, total) }
  const back = (r: number) => r - s.cuts.reduce((n, c) => n + Math.max(0, Math.min(c.end, r) - c.start), 0)
  const show = (k: number) => { if (video.current) video.current.currentTime = Math.max(0, raw(k) - 0.05) }
  useEffect(() => { let f = 0; const tick = () => { const v = video.current; if (v && !v.paused) { const cut = s.cuts.find(c => v.currentTime >= c.start && v.currentTime < c.end); if (cut) v.currentTime = cut.end; const k = back(v.currentTime); setNow(k); if (k >= at) { v.pause(); play(false) } } f = requestAnimationFrame(tick) }; tick(); return () => cancelAnimationFrame(f) }, [at])
  const toggle = () => { const v = video.current!; if (v.paused) { if (now >= at - 0.05) v.currentTime = raw(Math.max(0, at - 5)); v.play().then(() => play(true), () => {}) } else { v.pause(); play(false) } }
  return (
    <Modal wide title="Rewind" onClose={() => rec.cancelRewind()} footer={<><Button onClick={() => rec.cancelRewind()}>Cancel</Button><Button kind="rec" icon={<CornerDownLeft size={16} />} onClick={() => rec.trimAndResume(raw(at))}>{kept - at < 0.1 ? 'Resume recording' : 'Trim and resume'}</Button></>}>
      <p>Drag back to just before the mistake. Recording picks up from there. You can bring trimmed parts back later in the editor.</p>
      <video ref={video} src={s.rewind!.url} playsInline preload="auto" onLoadedMetadata={() => show(at)} onClick={toggle} />
      <div className="rewind-row"><IconButton label={playing ? 'Pause' : 'Play the last few seconds'} onClick={toggle}>{playing ? <Pause size={18} /> : <Play size={18} />}</IconButton>
        <div className="rewind-track" style={{ '--at': `${at / kept * 100}%`, '--now': `${Math.min(now, at) / kept * 100}%` } as any}><input type="range" min={0} max={kept} step={0.05} value={at} aria-label="Keep up to" aria-valuetext={clock(at)} onChange={e => { const v = +e.target.value; video.current?.pause(); play(false); setAt(v); setNow(v); show(v) }} /></div>
        <output>{clock(at, true)}</output></div>
      <p className="note">{kept - at < 0.1 ? 'Nothing will be removed.' : `Removes the last ${(kept - at).toFixed(1)} seconds.`}</p>
    </Modal>
  )
}
function Saving({ rec, s }: { rec: Recorder; s: RecorderState }) {
  const save = () => { const b = rec.localCopy(); if (b) { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(b), download: `ideoz-recording.${b.type.includes('matroska') ? 'mkv' : 'webm'}` }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000) } }
  return (
    <div className="saving" role="alert"><div>
      {s.phase === 'saving' ? <><span className="spinner"><i /></span><h2>Saving your video</h2><p>{s.stalled ? 'Waiting for the connection to come back. Keep this tab open.' : 'Your link will be ready in a moment.'}</p>{s.stalled && <Button icon={<Download size={16} />} onClick={save}>Save a copy to this computer</Button>}</>
        : <><h2>Your video is not saved yet</h2><p>{s.error} Nothing is lost while this tab stays open.</p><div className="row"><Button kind="primary" onClick={() => rec.save()}>Try again</Button><Button icon={<Download size={16} />} onClick={save}>Save a copy to this computer</Button><Button kind="ghost" onClick={() => rec.discard()}>Delete it</Button></div></>}
    </div></div>
  )
}
