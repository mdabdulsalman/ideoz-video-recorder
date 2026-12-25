/** Everything the recorded picture is made of. Runs in the worker, or on the page in browsers without worker video. */
export type Shape = 'circle' | 'squircle' | 'wide' | 'tall'
export type Size = 's' | 'm' | 'l'
export type FilterName = 'none' | 'vivid' | 'mono' | 'warm' | 'cool' | 'fade'
export interface Box { id: string; x: number; y: number; w: number; h: number }
export interface Backdrop { id: string; title: string; body: string }

export interface SceneState {
  /** 'screen' shows the captured screen, 'backdrop' a designed background, 'camera' the camera alone, 'waiting' the empty stage. */
  base: 'screen' | 'backdrop' | 'camera' | 'waiting'
  camera: boolean
  cameraFull: boolean
  /** Centre of the bubble, 0–1 of the picture. */
  bubble: { x: number; y: number }
  size: Size
  shape: Shape
  mirror: boolean
  filter: FilterName
  autoLight: boolean
  avatar: boolean
  initials: string
  backdrop: Backdrop
  blurs: Box[]
}

export const SIZE: Record<Size, number> = { s: 0.2, m: 0.29, l: 0.42 }
export const FILTERS: Record<FilterName, { label: string; css: string }> = {
  none: { label: 'None', css: 'none' },
  vivid: { label: 'Vivid', css: 'saturate(1.45) contrast(1.06)' },
  mono: { label: 'Mono', css: 'grayscale(1) contrast(1.08)' },
  warm: { label: 'Warm', css: 'sepia(0.28) saturate(1.25)' },
  cool: { label: 'Cool', css: 'hue-rotate(-14deg) saturate(1.08) brightness(1.03)' },
  fade: { label: 'Fade', css: 'contrast(0.86) brightness(1.08) saturate(0.85)' },
}
export const BACKDROPS: { id: string; name: string; colors: [string, string, string]; ink: string }[] = [
  { id: 'pine', name: 'Pine', colors: ['#0b3b30', '#0f6b53', '#59b38f'], ink: '#f2fff9' },
  { id: 'marigold', name: 'Marigold', colors: ['#ffb629', '#ffd36e', '#fff0c2'], ink: '#2b1c00' },
  { id: 'tide', name: 'Tide', colors: ['#0f2f57', '#2a6fb0', '#8fd0e8'], ink: '#f4fbff' },
  { id: 'clay', name: 'Clay', colors: ['#7c2f1d', '#d2613f', '#f3b08a'], ink: '#fff8f3' },
  { id: 'mist', name: 'Mist', colors: ['#dfe8e5', '#eef3f1', '#ffffff'], ink: '#10201b' },
  { id: 'night', name: 'Night', colors: ['#0b0f0e', '#18211f', '#2b3a36'], ink: '#eef5f2' },
]

/** Bubble size in pixels for a picture of W×H. */
export function bubbleRect(s: Pick<SceneState, 'size' | 'shape' | 'bubble'>, W: number, H: number) {
  const base = SIZE[s.size] * Math.min(H, W * 0.75)
  const w = s.shape === 'wide' ? base * 1.42 : s.shape === 'tall' ? base * 0.78 : base
  const h = s.shape === 'wide' ? base * 0.86 : s.shape === 'tall' ? base * 1.16 : base
  const m = 0.028 * Math.min(W, H)
  const cx = Math.min(W - m - w / 2, Math.max(m + w / 2, s.bubble.x * W))
  const cy = Math.min(H - m - h / 2, Math.max(m + h / 2, s.bubble.y * H))
  return { x: cx - w / 2, y: cy - h / 2, w, h, r: s.shape === 'circle' ? w / 2 : Math.min(w, h) * 0.24 }
}
/** Let go near a corner or the middle of an edge and the bubble settles there, as in Loom. */
export function snap(p: { x: number; y: number }) {
  const at = (v: number) => v < 0.27 ? 0 : v > 0.73 ? 1 : v
  let x = at(p.x), y = at(p.y)
  if ((y === 0 || y === 1) && x !== 0 && x !== 1 && Math.abs(x - 0.5) < 0.1) x = 0.5
  if ((x === 0 || x === 1) && y !== 0 && y !== 1 && Math.abs(y - 0.5) < 0.1) y = 0.5
  return { x, y }
}

type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D
export interface Frame { image: CanvasImageSource; w: number; h: number }
interface Stroke { points: { x: number; y: number }[]; color: string; done: number | null }
interface Bit { x: number; y: number; vx: number; vy: number; r: number; vr: number; c: string; w: number }

const STROKE_LIFE = 5000, STROKE_FADE = 600
const ease = (from: number, to: number, k: number) => Math.abs(to - from) < 0.0004 ? to : from + (to - from) * k

export class Scene {
  state: SceneState
  W = 1280; H = 720
  private strokes = new Map<string, Stroke>()
  private bits: Bit[] = []
  private live: { x: number; y: number; w: number; h: number; r: number; full: number; show: number } | null = null
  private last = 0
  private light = 1
  private probe: OffscreenCanvas | HTMLCanvasElement | null = null
  private probeAt = 0
  private make: (w: number, h: number) => OffscreenCanvas | HTMLCanvasElement

  constructor(state: SceneState, make: (w: number, h: number) => OffscreenCanvas | HTMLCanvasElement) { this.state = state; this.make = make }

  resize(w: number, h: number) { this.W = w; this.H = h; this.live = null }
  stroke(id: string, x: number, y: number, color: string) {
    const s = this.strokes.get(id)
    if (s) s.points.push({ x, y }); else this.strokes.set(id, { points: [{ x, y }], color, done: null })
  }
  endStroke(id: string, now: number) { const s = this.strokes.get(id); if (s) s.done = now }
  clearStrokes() { this.strokes.clear() }
  confetti() {
    const colors = ['#f2452d', '#ffc247', '#0f8f6c', '#2a6fb0', '#ffffff', '#ef8fb5']
    for (let i = 0; i < 160; i++) {
      const left = i % 2 === 0
      this.bits.push({ x: left ? 0 : 1, y: 0.9, vx: (left ? 1 : -1) * (0.15 + Math.random() * 0.75), vy: -(0.7 + Math.random() * 0.9), r: Math.random() * 6, vr: (Math.random() - 0.5) * 12, c: colors[i % colors.length], w: 0.006 + Math.random() * 0.009 })
    }
  }

  draw(ctx: Ctx, screen: Frame | null, camera: Frame | null, now: number) {
    const { W, H, state: s } = this
    const dt = Math.min(0.1, (now - this.last) / 1000 || 0.033)
    this.last = now
    ctx.globalAlpha = 1
    if (s.base === 'camera') {
      if (camera && s.camera) this.cover(ctx, camera, 0, 0, W, H)
      else { this.fill(ctx, 'night'); this.face(ctx, W / 2 - H * 0.16, H / 2 - H * 0.16, H * 0.32) }
    } else {
      if (s.base === 'screen' && screen) this.contain(ctx, screen)
      else if (s.base === 'backdrop') this.backdrop(ctx)
      else { ctx.fillStyle = '#0a1210'; ctx.fillRect(0, 0, W, H) }
      if (s.base !== 'waiting') for (const b of s.blurs) this.blur(ctx, b, s.base === 'screen' ? screen : null)
      this.bubble(ctx, camera, dt)
    }
    this.ink(ctx, now)
    this.pieces(ctx, dt)
  }

  private contain(ctx: Ctx, f: Frame) {
    const { W, H } = this, k = Math.min(W / f.w, H / f.h), w = f.w * k, h = f.h * k
    if (W - w > 1 || H - h > 1) { ctx.fillStyle = '#0a1210'; ctx.fillRect(0, 0, W, H) }
    ctx.drawImage(f.image, (W - w) / 2, (H - h) / 2, w, h)
  }
  private fill(ctx: Ctx, id: string) {
    const { W, H } = this, b = BACKDROPS.find(b => b.id === id) ?? BACKDROPS[0]
    const g = ctx.createLinearGradient(0, 0, W * 0.9, H)
    g.addColorStop(0, b.colors[0]); g.addColorStop(0.62, b.colors[1]); g.addColorStop(1, b.colors[2])
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H)
    return b
  }
  private backdrop(ctx: Ctx) {
    const { W, H, state: { backdrop } } = this, b = this.fill(ctx, backdrop.id)
    const size = H * 0.092, small = H * 0.05, maxW = W * 0.78, x = W * 0.11
    const font = (px: number, w: number) => `${w} ${px}px "Hanken Grotesk Variable", "Segoe UI", system-ui, sans-serif`
    const wrap = (text: string, f: string) => {
      ctx.font = f
      return text.split('\n').flatMap(line => {
        const out: string[] = []; let cur = ''
        for (const word of line.split(' ')) { const t = cur ? `${cur} ${word}` : word; if (cur && ctx.measureText(t).width > maxW) { out.push(cur); cur = word } else cur = t }
        return [...out, cur]
      })
    }
    const head = backdrop.title.trim() ? wrap(backdrop.title.trim(), font(size, 700)) : []
    const body = backdrop.body.trim() ? wrap(backdrop.body.trim(), font(small, 450)) : []
    let y = (H - head.length * size * 1.12 - (head.length && body.length ? size * 0.5 : 0) - body.length * small * 1.5) / 2
    ctx.fillStyle = b.ink; ctx.textBaseline = 'top'; ctx.textAlign = 'left'
    ctx.font = font(size, 700); for (const l of head) { ctx.fillText(l, x, y); y += size * 1.12 }
    if (head.length) y += size * 0.5
    ctx.font = font(small, 450); for (const l of body) { ctx.fillText(l, x, y); y += small * 1.5 }
  }
  private blur(ctx: Ctx, b: Box, screen: Frame | null) {
    const { W, H } = this, x = b.x * W, y = b.y * H, w = b.w * W, h = b.h * H
    if (w < 2 || h < 2) return
    if (screen && 'filter' in ctx) {
      // One pass, straight from the shared screen. Going through a second canvas, or reading this one back, cost five sixths of the
      // frame rate on integrated graphics. The radius is about 32 pixels in a 1080p picture, far wider than the strokes of ordinary text, which leaves nothing to read or recover.
      const r = H / 34, m = r * 2, k = Math.min(W / screen.w, H / screen.h), ox = (W - screen.w * k) / 2, oy = (H - screen.h * k) / 2
      ctx.save()
      ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip()
      ctx.fillStyle = '#0a1210'; ctx.fillRect(x, y, w, h)
      ctx.filter = `blur(${r.toFixed(1)}px)`
      // First a stretched copy that reaches past the box on every side. Without it, a box at the edge of the screen would fade to black there.
      ctx.drawImage(screen.image, (x - ox) / k, (y - oy) / k, w / k, h / k, x - m, y - m, w + 2 * m, h + 2 * m)
      ctx.drawImage(screen.image, (x - m - ox) / k, (y - m - oy) / k, (w + 2 * m) / k, (h + 2 * m) / k, x - m, y - m, w + 2 * m, h + 2 * m)
      ctx.restore()
      return
    }
    // Shrinking to a handful of pixels destroys the detail for good.
    const cell = Math.max(14, H / 38), tw = Math.max(1, Math.round(w / cell)), th = Math.max(1, Math.round(h / cell))
    this.probe ??= this.make(512, 512)
    const p = this.probe.getContext('2d') as Ctx
    p.imageSmoothingEnabled = true; p.imageSmoothingQuality = 'high'
    p.drawImage(ctx.canvas, x, y, w, h, 0, 0, tw, th)
    ctx.imageSmoothingEnabled = true
    ctx.drawImage(this.probe, 0, 0, tw, th, x, y, w, h)
  }
  private css() {
    const s = this.state, base = FILTERS[s.filter].css
    const light = s.autoLight && this.light > 1.02 ? `brightness(${this.light.toFixed(3)})` : ''
    return [base === 'none' ? '' : base, light].filter(Boolean).join(' ') || 'none'
  }
  private cover(ctx: Ctx, f: Frame, x: number, y: number, w: number, h: number) {
    if (this.state.autoLight) this.measure(f)
    const k = Math.max(w / f.w, h / f.h), sw = w / k, sh = h / k
    ctx.save()
    if ('filter' in ctx) ctx.filter = this.css()
    if (this.state.mirror) { ctx.translate(2 * x + w, 0); ctx.scale(-1, 1) }
    ctx.drawImage(f.image, (f.w - sw) / 2, (f.h - sh) / 2, sw, sh, x, y, w, h)
    ctx.restore()
  }
  /** Look at the camera's brightness once a second and lift dark rooms gently. */
  private measure(f: Frame) {
    if (this.last - this.probeAt < 1000) return
    this.probeAt = this.last
    const c = this.make(16, 9), p = c.getContext('2d') as Ctx
    p.drawImage(f.image, 0, 0, 16, 9)
    const d = p.getImageData(0, 0, 16, 9).data
    let sum = 0
    for (let i = 0; i < d.length; i += 4) sum += d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114
    const target = Math.min(1.7, Math.max(1, 118 / Math.max(20, sum / (d.length / 4))))
    this.light += (target - this.light) * 0.35
  }
  private face(ctx: Ctx, x: number, y: number, d: number) {
    ctx.fillStyle = '#0f8f6c'; ctx.beginPath(); ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#fff'; ctx.font = `650 ${d * 0.38}px "Hanken Grotesk Variable", "Segoe UI", system-ui, sans-serif`
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(this.state.initials, x + d / 2, y + d / 2 + d * 0.02)
  }
  private bubble(ctx: Ctx, camera: Frame | null, dt: number) {
    const { W, H, state: s } = this
    const on = (s.camera && !!camera) || (s.avatar && !s.camera)
    const t = bubbleRect(s.camera ? s : { ...s, shape: 'circle' }, W, H), full = s.cameraFull && s.camera && camera ? 1 : 0
    const goal = full ? { x: 0, y: 0, w: W, h: H, r: 0 } : t
    if (!this.live) this.live = { ...goal, full, show: on ? 1 : 0 }
    const l = this.live, k = 1 - Math.exp(-dt * 16)
    for (const key of ['x', 'y', 'w', 'h', 'r'] as const) l[key] = Math.abs(goal[key] - l[key]) < 0.5 ? goal[key] : l[key] + (goal[key] - l[key]) * k
    l.show = ease(l.show, on ? 1 : 0, k)
    if (l.show < 0.02) return
    const cx = l.x + l.w / 2, cy = l.y + l.h / 2, w = l.w * l.show, h = l.h * l.show, x = cx - w / 2, y = cy - h / 2, r = l.r * l.show
    if (w < 4) return
    if (!s.camera || !camera) return this.face(ctx, x, y, Math.min(w, h))
    const path = () => { ctx.beginPath(); ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2)) }
    ctx.save()
    if (!full) { ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = H * 0.022; ctx.shadowOffsetY = H * 0.006; ctx.fillStyle = '#111'; path(); ctx.fill() }
    ctx.restore(); ctx.save()
    path(); ctx.clip()
    this.cover(ctx, camera, x, y, w, h)
    ctx.restore()
  }
  private ink(ctx: Ctx, now: number) {
    const { W, H } = this
    for (const [id, s] of this.strokes) {
      let a = 1
      if (s.done !== null) { const age = now - s.done; if (age > STROKE_LIFE) { this.strokes.delete(id); continue } a = Math.min(1, (STROKE_LIFE - age) / STROKE_FADE) }
      ctx.save()
      ctx.globalAlpha = a; ctx.strokeStyle = ctx.fillStyle = s.color; ctx.lineWidth = H * 0.0075; ctx.lineCap = ctx.lineJoin = 'round'
      const p = s.points
      ctx.beginPath()
      if (p.length === 1) { ctx.arc(p[0].x * W, p[0].y * H, H * 0.006, 0, 7); ctx.fill() } else {
        ctx.moveTo(p[0].x * W, p[0].y * H)
        for (let i = 1; i < p.length - 1; i++) ctx.quadraticCurveTo(p[i].x * W, p[i].y * H, (p[i].x + p[i + 1].x) / 2 * W, (p[i].y + p[i + 1].y) / 2 * H)
        ctx.lineTo(p.at(-1)!.x * W, p.at(-1)!.y * H); ctx.stroke()
      }
      ctx.restore()
    }
  }
  private pieces(ctx: Ctx, dt: number) {
    if (!this.bits.length) return
    const { W, H } = this
    this.bits = this.bits.filter(b => b.y < 1.05)
    for (const b of this.bits) {
      b.vy += 1.35 * dt; b.vx *= 1 - 0.9 * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.r += b.vr * dt
      ctx.save(); ctx.translate(b.x * W, b.y * H); ctx.rotate(b.r); ctx.scale(1, Math.cos(b.r * 1.7)); ctx.fillStyle = b.c
      ctx.fillRect(-b.w * W / 2, -b.w * W / 3, b.w * W, b.w * W * 0.62); ctx.restore()
    }
  }
}
