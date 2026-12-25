import { Scene, type Frame, type SceneState } from './scene'

type Which = 'screen' | 'camera'
const FPS = 30
/** Page timers slow to once a second in a hidden tab, and you are usually in another app while recording. Worker timers do not. */
const CLOCK = `let t=performance.now(),n=0;const go=()=>{postMessage(0);n++;const d=t+n*${1000 / FPS}-performance.now();if(d<-500){t=performance.now();n=0}setTimeout(go,Math.max(0,d))};go()`

/**
 * Combines screen, camera and drawings into one video track.
 *
 * This draws on a page canvas on purpose. Doing it in a worker with MediaStreamTrackGenerator looks better on paper, but
 * with a real captured screen on integrated graphics Chrome needs about 90 ms to take back each frame (10 per second or
 * fewer). The canvas holds 30.
 */
export class Compositor {
  readonly track: MediaStreamTrack
  /** Reports how far behind the recording is, so that drawing can ease off instead of falling further behind. */
  lag: (() => number) | null = null
  onScreenSize: ((w: number, h: number) => void) | null = null
  /** Must stay on the page while recording: Chrome delivers only a few frames a second from a canvas that is not displayed. It doubles as the preview. */
  readonly canvas = document.createElement('canvas')
  private scene: Scene
  private videos: Partial<Record<Which, HTMLVideoElement>> = {}
  private clock: Worker
  private seen = ''

  constructor(state: SceneState, width: number, height: number) {
    Object.assign(this.canvas, { width, height })
    const ctx = this.canvas.getContext('2d', { alpha: false })!
    this.scene = new Scene(state, (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }))
    this.scene.resize(width, height)
    this.scene.draw(ctx, null, null, performance.now())
    this.track = this.canvas.captureStream(FPS).getVideoTracks()[0]
    const url = URL.createObjectURL(new Blob([CLOCK], { type: 'text/javascript' }))
    this.clock = new Worker(url)
    let first = true, tick = 0
    this.clock.onmessage = () => {
      if (first) { first = false; URL.revokeObjectURL(url) }
      const s = this.videos.screen
      if (s?.videoWidth && `${s.videoWidth}x${s.videoHeight}` !== this.seen) { this.seen = `${s.videoWidth}x${s.videoHeight}`; this.onScreenSize?.(s.videoWidth, s.videoHeight) }
      const lag = this.lag?.() ?? 0
      // A steady delay is harmless, because every picture keeps the time it was drawn. Only a growing one has to be stopped.
      if (tick++ % (lag > 1000 ? 3 : lag > 600 ? 2 : 1)) return
      this.scene.draw(ctx, this.frame('screen'), this.frame('camera'), performance.now())
    }
  }
  private frame(w: Which): Frame | null { const v = this.videos[w]; return v && v.readyState >= 2 && v.videoWidth ? { image: v, w: v.videoWidth, h: v.videoHeight } : null }
  setSource(which: Which, track: MediaStreamTrack | null) {
    const old = this.videos[which]
    if (old) { old.srcObject = null; delete this.videos[which]; if (which === 'screen') this.seen = '' }
    if (!track) return
    const v = this.videos[which] = document.createElement('video')
    v.muted = v.playsInline = true; v.srcObject = new MediaStream([track]); v.play().catch(() => {})
    // Chrome pauses a video when its tab is hidden in some cases. It must keep going for the recording.
    v.onpause = () => { if (this.videos[which] === v) v.play().catch(() => {}) }
  }
  setState(s: SceneState) { this.scene.state = s }
  setSize(w: number, h: number) { if (this.canvas.width !== w || this.canvas.height !== h) { Object.assign(this.canvas, { width: w, height: h }); this.scene.resize(w, h) } }
  stroke(id: string, x: number, y: number, color: string) { this.scene.stroke(id, x, y, color) }
  endStroke(id: string) { this.scene.endStroke(id, performance.now()) }
  clearStrokes() { this.scene.clearStrokes() }
  confetti() { this.scene.confetti() }
  stop() { this.clock.terminate(); this.track.stop(); this.setSource('screen', null); this.setSource('camera', null) }
}
