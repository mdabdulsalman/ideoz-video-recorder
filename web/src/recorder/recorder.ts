import { api, message } from '../api'
import { sleep } from './clock'
import { Compositor } from './compositor'
import { BuiltInRecorder, chooseEncoder, DirectRecorder, warmUp, type MediaSink } from './encoder'
import { snap, type Backdrop, type Box, type FilterName, type SceneState, type Shape, type Size } from './scene'
import { Uploader } from './uploader'

export type Mode = 'both' | 'screen' | 'camera'
export type Surface = 'monitor' | 'window' | 'browser' | 'backdrop'
export interface Prefs {
  mode: Mode; surface: Surface; cameraId: string; cameraOn: boolean; micId: string; micOn: boolean; systemAudio: boolean
  countdown: boolean; mirror: boolean; autoLight: boolean; noise: boolean; showTime: boolean; floating: boolean; quality: 720 | 1080 | 1440
  size: Size; shape: Shape; bubble: { x: number; y: number }; filter: FilterName; avatar: boolean; backdrop: Backdrop
  notes: string; notesSpeed: number; pen: string
}
const DEFAULTS: Prefs = {
  mode: 'both', surface: 'monitor', cameraId: '', cameraOn: true, micId: '', micOn: true, systemAudio: true,
  countdown: true, mirror: true, autoLight: false, noise: true, showTime: true, floating: true, quality: 1080,
  size: 'm', shape: 'circle', bubble: { x: 0, y: 1 }, filter: 'none', avatar: false, backdrop: { id: 'pine', title: '', body: '' },
  notes: '', notesSpeed: 3, pen: '#f2452d',
}
export type Phase = 'setup' | 'picking' | 'countdown' | 'recording' | 'paused' | 'rewind' | 'saving' | 'failed' | 'done'
export type DeviceState = 'off' | 'starting' | 'on' | 'denied' | 'missing' | 'busy'
export interface Cut { start: number; end: number }
export interface RecorderState {
  phase: Phase; prefs: Prefs; count: number; cameras: MediaDeviceInfo[]; mics: MediaDeviceInfo[]; camera: DeviceState; mic: DeviceState
  captured: Surface | null; hasSystemAudio: boolean; tool: 'none' | 'draw' | 'blur'; blurs: Box[]; cameraFull: boolean
  confirm: 'restart' | 'delete' | null; stalled: boolean; notice: string | null; error: string | null
  width: number; height: number; rewind: { url: string; length: number } | null; cuts: Cut[]; doneId: string | null; pip: Window | null; saved: number
}

const KEY = 'ideoz.recorder'
const loadPrefs = (): Prefs => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') } } catch { return DEFAULTS } }
const MIME = ['video/webm;codecs=h264,opus', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
const BITRATE = { 720: 5_000_000, 1080: 8_000_000, 1440: 13_000_000 }
const BOX = { 720: [1280, 720], 1080: [1920, 1080], 1440: [2560, 1440] } as const

export const supported = {
  screen: () => !!navigator.mediaDevices?.getDisplayMedia && 'MediaRecorder' in window,
  devices: () => !!navigator.mediaDevices?.getUserMedia,
  floating: () => 'documentPictureInPicture' in window,
}

export class Recorder {
  state: RecorderState
  cameraStream: MediaStream | null = null
  private listeners = new Set<() => void>()
  private comp: Compositor
  private screen: MediaStream | null = null
  private micStream: MediaStream | null = null
  private audio: { ctx: AudioContext; out: MediaStreamAudioDestinationNode; meter: AnalyserNode; mic: MediaStreamAudioSourceNode | null; sys: MediaStreamAudioSourceNode | null } | null = null
  private mr: MediaSink | null = null
  private config: VideoEncoderConfig | null = null
  private up: Uploader | null = null
  private run = 0
  private ran = 0
  private since: number | null = null
  private disposed = false
  private initials: string
  private cleanups: (() => void)[] = []

  constructor(name: string) {
    this.initials = name.split(/\s+/).map(w => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase() || '🙂'
    this.state = {
      phase: 'setup', prefs: loadPrefs(), count: 0, cameras: [], mics: [], camera: 'off', mic: 'off', captured: null, hasSystemAudio: false,
      tool: 'none', blurs: [], cameraFull: false, confirm: null, stalled: false, notice: null, error: null, width: 1920, height: 1080,
      rewind: null, cuts: [], doneId: null, pip: null, saved: 0,
    }
    const [w, h] = BOX[this.state.prefs.quality]
    this.state.width = w; this.state.height = h
    this.comp = new Compositor(this.scene(), w, h)
    this.comp.onScreenSize = (sw, sh) => { if (!this.mr) this.fit(sw, sh) }
    this.prepare()
  }

  /** The combined picture. The page shows it as the live preview. */
  get canvas() { return this.comp.canvas }
  subscribe = (f: () => void) => { this.listeners.add(f); return () => { this.listeners.delete(f) } }
  snapshot = () => this.state
  private set(p: Partial<RecorderState>) {
    this.state = { ...this.state, ...p }
    this.comp?.setState(this.scene())
    this.listeners.forEach(f => f())
  }
  setPrefs(p: Partial<Prefs>) {
    const before = this.state.prefs, prefs = { ...before, ...p }
    localStorage.setItem(KEY, JSON.stringify(prefs))
    this.set({ prefs })
    if (p.cameraId !== undefined && p.cameraId !== before.cameraId || p.cameraOn !== undefined && p.cameraOn !== before.cameraOn || p.mode !== undefined && p.mode !== before.mode || p.quality) this.syncCamera(p.cameraId !== undefined)
    if (p.micId !== undefined && p.micId !== before.micId || p.micOn !== undefined && p.micOn !== before.micOn || p.noise !== undefined && p.noise !== before.noise) this.syncMic(true)
    if (!this.live && (p.quality || p.mode || p.surface)) this.refit()
  }
  get live() { return ['recording', 'paused', 'rewind'].includes(this.state.phase) }
  /** A recording is open that would be lost or cut short by leaving. */
  get active() { return this.live || this.state.phase === 'saving' || this.state.phase === 'countdown' }
  elapsed() { return (this.ran + (this.since === null ? 0 : performance.now() - this.since)) / 1000 }
  /** What the viewer will see: recorded time less anything rewound. */
  kept() { const e = this.elapsed(); return e - this.state.cuts.reduce((s, c) => s + Math.min(c.end, e) - c.start, 0) }

  private scene(): SceneState {
    const { prefs: p, camera, blurs, cameraFull } = this.state
    const wants = p.mode !== 'screen' && p.cameraOn && camera === 'on'
    return {
      base: p.mode === 'camera' ? 'camera' : p.surface === 'backdrop' ? 'backdrop' : this.screen ? 'screen' : 'waiting',
      camera: wants, cameraFull, bubble: p.bubble, size: p.size, shape: p.shape, mirror: p.mirror, filter: p.filter, autoLight: p.autoLight,
      avatar: p.mode === 'both' && p.avatar, initials: this.initials, backdrop: p.backdrop, blurs,
    }
  }
  private fit(w: number, h: number) {
    const [bw, bh] = BOX[this.state.prefs.quality], tall = h > w
    const k = Math.min(1, (tall ? bh : bw) / w, (tall ? bw : bh) / h)
    const width = Math.max(2, Math.round(w * k / 2) * 2), height = Math.max(2, Math.round(h * k / 2) * 2)
    this.comp.setSize(width, height)
    this.set({ width, height })
  }
  private refit() {
    const p = this.state.prefs, s = p.mode === 'camera' ? this.cameraStream?.getVideoTracks()[0]?.getSettings() : null
    if (s?.width && s.height) this.fit(s.width, s.height)
    else if (!this.screen) { const [w, h] = BOX[p.quality]; this.fit(w, h) }
  }

  /* ---------- camera and microphone ---------- */
  private async prepare() {
    if (!supported.devices()) return
    const onChange = () => this.listDevices()
    navigator.mediaDevices.addEventListener('devicechange', onChange)
    const leaving = (e: BeforeUnloadEvent) => { if (this.active) { e.preventDefault(); e.returnValue = '' } }
    const gone = () => { if (this.mr && this.up?.id) navigator.sendBeacon(`/api/videos/${this.up.id}/abandon`) }
    addEventListener('beforeunload', leaving); addEventListener('pagehide', gone)
    // Leaving the tab mid-recording brings up the floating controls by itself where Chrome allows it.
    try { (navigator.mediaSession as any).setActionHandler('enterpictureinpicture', () => { if (this.live && this.state.prefs.floating) this.openFloating() }) } catch {}
    this.cleanups.push(() => navigator.mediaDevices.removeEventListener('devicechange', onChange), () => removeEventListener('beforeunload', leaving), () => removeEventListener('pagehide', gone))
    await this.listDevices()
    await this.askOnce()
    await Promise.all([this.syncCamera(), this.syncMic()])
    warmUp()
  }
  /** First visit: ask for camera and microphone in one prompt instead of two. */
  private async askOnce() {
    const p = this.state.prefs, { cameras, mics } = this.state
    if (!cameras.length || !mics.length || cameras.some(c => c.label) || mics.some(m => m.label) || p.mode === 'screen' || !p.cameraOn || !p.micOn) return
    this.set({ camera: 'starting', mic: 'starting' })
    await navigator.mediaDevices.getUserMedia({ video: true, audio: true }).then(s => s.getTracks().forEach(t => t.stop()), () => {})
  }
  private async listDevices() {
    const all = await navigator.mediaDevices.enumerateDevices().catch(() => [])
    this.set({ cameras: all.filter(d => d.kind === 'videoinput'), mics: all.filter(d => d.kind === 'audioinput') })
  }
  private why = (e: unknown): DeviceState => ({ NotAllowedError: 'denied', NotFoundError: 'missing', OverconstrainedError: 'missing' } as const)[(e as DOMException).name as 'NotFoundError'] ?? 'busy'
  private camJob = 0
  async syncCamera(force = false) {
    const p = this.state.prefs, want = p.mode !== 'screen' && p.cameraOn && !this.disposed
    if (want && this.cameraStream?.active && !force) return
    const job = ++this.camJob
    this.cameraStream?.getTracks().forEach(t => t.stop()); this.cameraStream = null; this.comp.setSource('camera', null)
    if (!want) return this.set({ camera: 'off', cameraFull: false })
    this.set({ camera: 'starting' })
    const ask = (deviceId?: string) => navigator.mediaDevices.getUserMedia({ video: { deviceId: deviceId ? { exact: deviceId } : undefined, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } })
    try {
      // The remembered camera may be unplugged today: use whichever one is there.
      const s = await ask(p.cameraId).catch(e => { if (p.cameraId && this.why(e) === 'missing') return ask(); throw e })
      if (job !== this.camJob || this.disposed) return s.getTracks().forEach(t => t.stop())
      this.cameraStream = s
      s.getVideoTracks()[0].onended = () => { if (this.cameraStream === s) { this.cameraStream = null; this.comp.setSource('camera', null); this.set({ camera: 'missing', notice: 'Your camera was disconnected. The recording is still going.' }) } }
      this.comp.setSource('camera', s.getVideoTracks()[0])
      this.set({ camera: 'on' })
      if (!this.live) this.refit()
      this.listDevices()
    } catch (e) { if (job === this.camJob) this.set({ camera: this.why(e) }) }
  }
  private micJob = 0
  async syncMic(force = false) {
    const p = this.state.prefs, want = p.micOn && !this.disposed
    if (want && this.micStream?.active && !force) return
    const job = ++this.micJob
    this.micStream?.getTracks().forEach(t => t.stop()); this.micStream = null
    this.audio?.mic?.disconnect(); if (this.audio) this.audio.mic = null
    if (!want) return this.set({ mic: 'off' })
    this.set({ mic: 'starting' })
    const ask = (deviceId?: string) => navigator.mediaDevices.getUserMedia({ audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: p.noise, noiseSuppression: p.noise, autoGainControl: true } })
    try {
      const s = await ask(p.micId).catch(e => { if (p.micId && this.why(e) === 'missing') return ask(); throw e })
      if (job !== this.micJob || this.disposed) return s.getTracks().forEach(t => t.stop())
      this.micStream = s
      s.getAudioTracks()[0].onended = () => { if (this.micStream === s) { this.micStream = null; this.set({ mic: 'missing', notice: 'Your microphone was disconnected. The recording is still going, without your voice.' }) } }
      this.wireMic()
      this.set({ mic: 'on' })
      this.listDevices()
    } catch (e) { if (job === this.micJob) this.set({ mic: this.why(e) }) }
  }
  private mixer() {
    if (!this.audio) {
      const ctx = new AudioContext({ sampleRate: 48000 }), meter = ctx.createAnalyser()
      meter.fftSize = 512
      this.audio = { ctx, out: ctx.createMediaStreamDestination(), meter, mic: null, sys: null }
    }
    return this.audio
  }
  private wireMic() {
    if (!this.micStream) return
    const a = this.mixer()
    a.mic?.disconnect()
    a.mic = a.ctx.createMediaStreamSource(this.micStream); a.mic.connect(a.meter); a.mic.connect(a.out)
  }
  private samples = new Float32Array(512)
  /** Microphone loudness right now, 0–1. */
  level() {
    if (!this.audio?.mic) return 0
    if (this.audio.ctx.state === 'suspended') this.audio.ctx.resume().catch(() => {})
    this.audio.meter.getFloatTimeDomainData(this.samples)
    let sum = 0
    for (const v of this.samples) sum += v * v
    return Math.min(1, Math.sqrt(Math.sqrt(sum / this.samples.length)) * 1.9)
  }

  /* ---------- starting ---------- */
  /** Must be called straight from a click: the browser only opens its picker and the floating window then. */
  async start() {
    if (this.state.phase !== 'setup') return
    const p = this.state.prefs, run = ++this.run, needsScreen = p.mode !== 'camera' && p.surface !== 'backdrop'
    this.set({ phase: 'picking', error: null, notice: null, blurs: [], cuts: [], tool: 'none', cameraFull: false, captured: null, hasSystemAudio: false })
    const ctx = this.mixer().ctx
    ctx.resume().catch(() => {})
    if (needsScreen) {
      const [w, h] = BOX[p.quality]
      // This order matters. A floating window that opens while Chrome's picker is up makes Chrome cancel the picker.
      if (p.floating) await this.openFloating()
      if (run !== this.run || this.disposed) return this.closeFloating()
      // Let the browser scale the screen while capturing it. Shrinking a 2560-wide picture here instead costs a third of the frames on integrated graphics.
      const asking = navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: p.surface as any, frameRate: { ideal: 30, max: 60 }, width: { max: w }, height: { max: h } }, audio: p.systemAudio,
        ...{ systemAudio: p.systemAudio ? 'include' : 'exclude', surfaceSwitching: 'include', selfBrowserSurface: 'exclude', monitorTypeSurfaces: 'include' } as any,
      })
      try { this.screen = await asking } catch (e) {
        this.closeFloating()
        const denied = (e as DOMException).name === 'NotAllowedError'
        this.set({ phase: 'setup', ...(denied && !/\bsystem\b/i.test(message(e)) ? { notice: 'Nothing was shared, so nothing was recorded.' } : { error: denied ? 'Your computer is blocking screen recording for this browser. Allow it in your system’s privacy settings.' : `Could not capture the screen: ${message(e)}` }) })
        return
      }
      if (run !== this.run || this.disposed) return this.dropScreen()
      const t = this.screen.getVideoTracks()[0], kind = (t.getSettings() as any).displaySurface as Surface
      t.contentHint = 'detail'
      t.onended = () => { if (this.mr) this.stop(); else this.discard() }
      const sized = new Promise<void>(r => { const old = this.comp.onScreenSize; this.comp.onScreenSize = (sw, sh) => { old?.(sw, sh); this.comp.onScreenSize = old; r() } })
      this.comp.setSource('screen', t)
      const sys = this.screen.getAudioTracks()
      if (sys.length) { const a = this.mixer(); a.sys = a.ctx.createMediaStreamSource(new MediaStream(sys)); a.sys.connect(a.out) }
      this.set({ captured: kind ?? p.surface, hasSystemAudio: sys.length > 0 })
      await Promise.race([sized, sleep(1500)])
    }
    this.up = this.newUpload()
    if (await this.getReady(run)) this.begin()
  }
  private pickEncoder() { const { width, height, prefs } = this.state; return chooseEncoder(width, height, BITRATE[prefs.quality]) }
  private async getReady(run: number) {
    const pick = this.pickEncoder()
    if (!await this.countdown(run)) return false
    // A shared tab changes size in its first moments, when the browser sharpens it and puts a "sharing" bar above it.
    if (this.screen && !this.state.prefs.countdown) for (let was = '', same = 0, i = 0; same < 4 && i < 15; i++) { const is = `${this.state.width}x${this.state.height}`; same = is === was ? same + 1 : 0; was = is; await sleep(100) }
    const c = await pick
    this.config = c && (c.width !== this.state.width || c.height !== this.state.height) ? await this.pickEncoder() : c
    return run === this.run
  }
  private newUpload() {
    const d = new Date(), title = `${this.state.prefs.mode === 'camera' ? 'Camera' : 'Screen'} recording, ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })} at ${d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
    const up: Uploader = new Uploader(title, MIME.find(m => MediaRecorder.isTypeSupported(m)) ?? '', () => { if (this.up === up) this.set({ stalled: up.stalled, saved: up.sent }) })
    return up
  }
  private async countdown(run: number) {
    for (let n = this.state.prefs.countdown ? 3 : 0; n > 0; n--) {
      this.set({ phase: 'countdown', count: n })
      await sleep(1000)
      if (run !== this.run || this.state.phase !== 'countdown') return false
    }
    return run === this.run
  }
  private begin() {
    const bits = BITRATE[this.state.prefs.quality], sound = this.mixer().out.stream.getAudioTracks()[0]
    const mr: MediaSink = this.mr = this.config ? new DirectRecorder(this.comp.track, sound, this.config, 128_000)
      : new BuiltInRecorder(this.comp.track, sound, { mimeType: MIME.find(m => MediaRecorder.isTypeSupported(m)), videoBitsPerSecond: bits, audioBitsPerSecond: 128_000, videoKeyFrameIntervalDuration: 2000 } as MediaRecorderOptions)
    if (this.config) this.comp.setSize(this.config.width, this.config.height)
    this.comp.lag = () => mr instanceof DirectRecorder ? mr.lag : 0
    this.playable = file => mr.playable(file)
    const up = this.up!
    mr.ondataavailable = e => up.add(e.data)
    mr.onerror = e => { this.set({ notice: `The browser stopped recording: ${message(e.error)}. Everything until now is saved.` }); this.stop() }
    mr.start(1000)
    // Not in MediaRecorder's 'start' event: Chrome can send it seconds late, although it has been recording since start(). Rewind cuts rely on this clock matching the file.
    this.ran = 0; this.since = performance.now()
    this.set({ phase: 'recording' })
    this.keepAlive(++this.beat)
  }
  private beat = 0
  private async keepAlive(beat: number) {
    while (beat === this.beat && this.live) {
      await sleep(20_000)
      if (beat === this.beat && this.live && this.up?.id) api('POST', `/api/videos/${this.up.id}/alive`).catch(() => {})
    }
  }

  /* ---------- while recording ---------- */
  private freeze() { if (this.since !== null) { this.ran += performance.now() - this.since; this.since = null } }
  pause() { if (this.state.phase !== 'recording') return; this.mr?.pause(); this.freeze(); this.set({ phase: 'paused' }) }
  resume() { if (this.state.phase !== 'paused') return; this.mr?.resume(); this.since = performance.now(); this.set({ phase: 'recording', confirm: null }) }
  toggle() { this.state.phase === 'recording' ? this.pause() : this.resume() }

  async rewind() {
    if (this.state.phase === 'recording') this.pause()
    if (this.state.phase !== 'paused' || !this.mr) return
    const mr = this.mr, up = this.up!
    await mr.flush()
    if (this.mr !== mr || this.state.phase !== 'paused') return
    this.set({ phase: 'rewind', rewind: { url: URL.createObjectURL(mr.playable(up.blob(mr.mimeType || 'video/webm'))), length: this.elapsed() } })
  }
  private closeRewind() { if (this.state.rewind) URL.revokeObjectURL(this.state.rewind.url) }
  cancelRewind() { if (this.state.phase !== 'rewind') return; this.closeRewind(); this.set({ phase: 'paused', rewind: null }) }
  /** Drop everything recorded after `at` (in recorded time) and carry on from there. */
  async trimAndResume(at: number) {
    if (this.state.phase !== 'rewind') return
    const end = this.elapsed(), start = Math.max(0, Math.min(at, end))
    this.closeRewind()
    const cuts = end - start < 0.1 ? this.state.cuts : [...this.state.cuts.filter(c => c.start < start).map(c => ({ ...c, end: Math.min(c.end, start) })), { start, end }]
    this.set({ rewind: null, cuts, phase: 'countdown' })
    if (!await this.countdown(this.run)) return
    this.mr?.resume(); this.since = performance.now()
    this.set({ phase: 'recording' })
  }

  /** Restart and delete pause first, so nothing extra is captured while you decide. */
  ask(confirm: 'restart' | 'delete') { if (!this.live) return; if (this.state.phase === 'recording') this.pause(); this.set({ confirm }) }
  dismiss() { this.set({ confirm: null }) }

  async restart() {
    if (!this.live) return
    const run = ++this.run
    this.closeRewind(); this.endCapture(); this.up?.discard(); this.comp.clearStrokes()
    this.set({ confirm: null, cuts: [], blurs: [], rewind: null, tool: 'none' })
    this.up = this.newUpload()
    if (await this.getReady(run)) this.begin()
  }
  discard() {
    this.run++
    this.closeRewind(); this.endCapture(); this.up?.discard(); this.up = null
    this.dropScreen(); this.closeFloating(); this.comp.clearStrokes()
    this.set({ phase: 'setup', confirm: null, cuts: [], blurs: [], rewind: null, tool: 'none', captured: null, cameraFull: false, error: null })
    this.refit()
  }
  private endCapture() {
    this.beat++
    const mr = this.mr
    this.mr = null; this.ran = 0; this.since = null
    if (mr && mr.state !== 'inactive') { mr.ondataavailable = null; mr.onerror = null; mr.stop() }
  }
  private dropScreen() {
    const s = this.screen
    this.screen = null
    s?.getTracks().forEach(t => { t.onended = null; t.stop() })
    this.audio?.sys?.disconnect(); if (this.audio) this.audio.sys = null
    this.comp.setSource('screen', null)
  }

  async stop() {
    if (!this.mr || this.state.phase === 'saving') return
    this.run++; this.beat++
    this.closeRewind(); this.freeze()
    const mr = this.mr, duration = this.elapsed()
    this.finish = { duration, cuts: this.state.cuts }
    this.set({ phase: 'saving', confirm: null, rewind: null, tool: 'none' })
    if (mr.state !== 'inactive') await new Promise<void>(r => { mr.onstop = () => r(); mr.stop() })
    this.mr = null
    this.dropScreen()
    this.cameraStream?.getTracks().forEach(t => t.stop()); this.micStream?.getTracks().forEach(t => t.stop())
    window.focus()
    await this.save()
  }
  private finish = { duration: 0, cuts: [] as Cut[] }
  async save() {
    const up = this.up!
    if (this.state.phase === 'failed') { up.retry(); this.set({ phase: 'saving', error: null }) }
    try {
      await up.drain()
      for (let i = 0; ; i++) {
        try { await api('POST', `/api/videos/${up.id}/finish`, this.finish); break } catch (e) { if (i >= 4 || (e as any).status >= 400) throw e; await sleep(1000 * (i + 1)) }
      }
      this.closeFloating()
      this.set({ phase: 'done', doneId: up.id })
    } catch (e) { this.set({ phase: 'failed', error: message(e) }) }
  }
  /** The recording as a file, straight from memory, for when the server cannot be reached. */
  private playable = (file: Blob) => file
  localCopy() { return this.up ? this.playable(this.up.blob(this.config ? 'video/x-matroska' : 'video/webm')) : null }

  /* ---------- bubble, pen, blur, confetti ---------- */
  moveBubble(x: number, y: number, drop = false) {
    const bubble = drop ? snap({ x, y }) : { x, y }
    if (drop) this.setPrefs({ bubble }); else this.set({ prefs: { ...this.state.prefs, bubble } })
  }
  toggleFull() { if (this.state.camera === 'on') this.set({ cameraFull: !this.state.cameraFull }) }
  setTool(tool: RecorderState['tool']) { this.set({ tool: this.state.tool === tool ? 'none' : tool }) }
  stroke(id: string, x: number, y: number) { this.comp.stroke(id, x, y, this.state.prefs.pen) }
  endStroke(id: string) { this.comp.endStroke(id) }
  setBlurs(blurs: Box[]) { this.set({ blurs }) }
  confetti() { this.comp.confetti() }
  clearNotice() { this.set({ notice: null, error: this.state.phase === 'failed' ? this.state.error : null }) }

  /* ---------- floating controls ---------- */
  async openFloating() {
    const dpip = (window as any).documentPictureInPicture
    if (!dpip || this.state.pip) return
    try {
      const win: Window = await dpip.requestWindow({ width: 300, height: 380 })
      if (this.disposed || this.state.phase === 'setup') return win.close()
      for (const el of document.head.querySelectorAll('style, link[rel="stylesheet"]')) win.document.head.append(el.cloneNode(true))
      win.document.documentElement.className = document.documentElement.className
      win.document.title = 'Ideoz'
      win.document.body.className = 'pip'
      win.addEventListener('pagehide', () => { if (this.state.pip === win) this.set({ pip: null }) })
      this.set({ pip: win })
    } catch { /* The controls in this tab still work. */ }
  }
  closeFloating() { this.state.pip?.close(); if (this.state.pip) this.set({ pip: null }) }

  dispose() {
    this.disposed = true; this.run++; this.beat++
    if (this.mr && this.up?.id) api('POST', `/api/videos/${this.up.id}/abandon`).catch(() => {})
    this.closeRewind(); this.endCapture(); this.dropScreen(); this.closeFloating()
    this.cameraStream?.getTracks().forEach(t => t.stop()); this.micStream?.getTracks().forEach(t => t.stop())
    this.comp.stop(); this.audio?.ctx.close().catch(() => {}); this.cleanups.forEach(f => f()); this.listeners.clear()
  }
}
