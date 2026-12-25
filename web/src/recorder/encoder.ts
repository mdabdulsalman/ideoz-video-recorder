/**
 * Records a video and an audio track by driving the browser's encoders directly, and writes a Matroska file as it goes.
 *
 * It has the parts of MediaRecorder's interface that the recorder uses. Why not MediaRecorder itself: on Windows its H.264
 * encoder can take one to seven seconds to wake up and loses the frames in between, and its 'start' event is late. Here
 * frames wait in line, and every frame's time comes from one clock, so cuts land where they should.
 */
declare const MediaStreamTrackProcessor: { new <T>(o: { track: MediaStreamTrack; maxBufferSize?: number }): { readable: ReadableStream<T> } }

export interface MediaSink {
  readonly mimeType: string
  state: RecordingState
  ondataavailable: ((e: { data: Blob }) => void) | null
  onstop: (() => void) | null
  onerror: ((e: { error: unknown }) => void) | null
  start(slice: number): void
  pause(): void
  resume(): void
  /** The recording so far as a file that can be played from any point. */
  playable(file: Blob): Blob
  /** Hands over everything recorded so far. */
  flush(): Promise<void>
  stop(): void
}
const FPS = 30, KEY_EVERY = 2000, RATE = 48000

/** The H.264 settings this computer can really use, or null when the browser cannot do this at all. */
export async function chooseEncoder(width: number, height: number, bitrate: number): Promise<VideoEncoderConfig | null> {
  if (!('VideoEncoder' in window && 'AudioEncoder' in window && 'MediaStreamTrackProcessor' in window)) return null
  // Level 4.0 covers 1080p at 30 frames a second, 5.0 covers 1440p.
  const codec = width * height > 1920 * 1088 ? 'avc1.640032' : 'avc1.640028'
  for (const hardwareAcceleration of (slowHardware ? ['prefer-software'] : ['no-preference', 'prefer-software']) as HardwareAcceleration[]) {
    const c: VideoEncoderConfig = { codec, width, height, bitrate, framerate: FPS, latencyMode: 'realtime', hardwareAcceleration, avc: { format: 'avc' } }
    if ((await VideoEncoder.isConfigSupported(c).catch(() => null))?.supported) return c
  }
  return null
}
let slowHardware = false
/** The first use of a hardware encoder loads graphics drivers. Doing it early means it is ready when someone presses record, and shows whether it works. */
export async function warmUp() {
  const c = await chooseEncoder(1920, 1080, 8e6)
  if (!c || c.hardwareAcceleration === 'prefer-software') return
  let made = 0
  const canvas = new OffscreenCanvas(1920, 1080), e = new VideoEncoder({ output: () => { made++ }, error: () => { slowHardware = true } })
  try {
    canvas.getContext('2d')!.fillRect(0, 0, 10, 10)
    e.configure(c)
    for (let i = 0; i < 3; i++) { const f = new VideoFrame(canvas, { timestamp: i * 33_000 }); e.encode(f); f.close() }
    await Promise.race([e.flush(), new Promise(r => setTimeout(r, 12_000))])
  } catch { /* counted below */ }
  if (!made) slowHardware = true
  if (e.state !== 'closed') e.close()
}

interface Block { track: 1 | 2; t: number; key: boolean; data: Uint8Array }

export class DirectRecorder implements MediaSink {
  readonly mimeType = 'video/x-matroska;codecs=avc1,opus'
  state: RecordingState = 'inactive'
  ondataavailable: MediaSink['ondataavailable'] = null
  onstop: MediaSink['onstop'] = null
  onerror: MediaSink['onerror'] = null
  private video: VideoEncoder
  private audio: AudioEncoder
  private tracks: MediaStreamTrack[]
  private config: VideoEncoderConfig
  private audioBitrate: number
  private blocks: Block[] = []
  /** Writes the start of the file, with the length once it is known. */
  private header: ((length?: number) => Uint8Array) | null = null
  private wrote = false
  /** Where each key picture is, counted in bytes from the end of the header. */
  private keys: { t: number; at: number }[] = []
  private size = 0
  private last = { 1: -1, 2: -1 }
  private begun = 0
  private heldAt: number | null = null
  private resumedAt = 0
  private held = 0
  private endAt: number | null = null
  private seen = 0
  /** How far behind the picture is, in milliseconds. It grows when the graphics chip cannot keep up. */
  lag = 0
  private lastKey = -Infinity
  private lastFed = -1
  private samples = 0
  private audioAt: number | null = null
  private audioOut = 0
  private timer = 0
  private broken = false

  constructor(video: MediaStreamTrack, audio: MediaStreamTrack, config: VideoEncoderConfig, audioBitrate: number) {
    this.tracks = [video.clone(), audio.clone()]; this.config = config; this.audioBitrate = audioBitrate
    const fail = (error: unknown) => { if (this.broken || this.state === 'inactive') return; this.broken = true; this.onerror?.({ error }) }
    this.video = new VideoEncoder({
      output: (c, m) => { const d = m?.decoderConfig; if (d?.description) this.header ??= length => head(this.config, d, length); this.keep(1, c.timestamp / 1000, c) }, error: fail,
    })
    // Sound is timed by counting it. That stays exact however irregularly the pieces arrive.
    this.audio = new AudioEncoder({ output: c => { this.keep(2, (this.audioAt ?? 0) + this.audioOut, c); this.audioOut += (c.duration ?? 20_000) / 1000 }, error: fail })
  }
  private keep(track: 1 | 2, t: number, c: EncodedVideoChunk | EncodedAudioChunk) {
    const data = new Uint8Array(c.byteLength); (c as EncodedVideoChunk).copyTo(data)
    this.last[track] = t; this.blocks.push({ track, t, key: c.type === 'key', data })
  }
  /** Recorded time, in milliseconds, for a moment on the page's clock. Pauses do not count. */
  private at(now: number) { return now - this.begun - this.held }

  start(slice: number) {
    this.video.configure(this.config)
    this.audio.configure({ codec: 'opus', sampleRate: RATE, numberOfChannels: 2, bitrate: this.audioBitrate })
    this.begun = this.resumedAt = performance.now(); this.state = 'recording'
    this.readVideo(); this.readAudio()
    this.timer = window.setInterval(() => this.emit(false), slice)
  }
  private async readVideo() {
    const r = new MediaStreamTrackProcessor<VideoFrame>({ track: this.tracks[0], maxBufferSize: 10 }).readable.getReader()
    let offset = Infinity
    for (;;) {
      const { value: f, done } = await r.read()
      if (done) return
      // Frames carry capture times on their own clock. The smallest delay seen so far lines that clock up with ours.
      const shown = f.timestamp / 1000, now = performance.now()
      offset = Math.min(offset + 0.01, now - shown)
      const wall = Math.min(now, shown + offset), end = this.endAt ?? this.heldAt
      this.lag = now - wall
      // After a pause or stop, pictures from before it are still on their way.
      if (wall >= this.resumedAt - 40 && (end === null || wall <= end) && this.video.state === 'configured' && this.video.encodeQueueSize < 90) {
        const t = Math.max(this.lastFed + 1, Math.round(this.at(Math.max(wall, this.resumedAt)))), keyFrame = t - this.lastKey >= KEY_EVERY
        this.lastFed = t; if (keyFrame) this.lastKey = t
        const g = new VideoFrame(f, { timestamp: t * 1000 })
        this.video.encode(g, { keyFrame }); g.close()
      }
      f.close(); this.seen = wall
    }
  }
  /** Waits for the pictures that were drawn before `t`. */
  private async drain(t: number) { for (let i = 0; i < 125 && this.seen < t && !this.broken; i++) await new Promise(r => setTimeout(r, 20)) }
  private async readAudio() {
    const r = new MediaStreamTrackProcessor<AudioData>({ track: this.tracks[1], maxBufferSize: 100 }).readable.getReader()
    let offset = Infinity
    for (;;) {
      const { value: d, done } = await r.read()
      if (done) return
      // Lined up with our clock the same way as the pictures, so sound that waited in a queue still lands at the moment it was heard.
      const length = d.numberOfFrames / d.sampleRate * 1000, shown = d.timestamp / 1000, now = performance.now(), end = this.endAt ?? this.heldAt
      offset = Math.min(offset + 0.01, now - length - shown)
      const wall = Math.min(now - length, shown + offset)
      if (wall >= this.resumedAt - length && (end === null || wall < end) && this.audio.state === 'configured') {
        const t = Math.max(0, this.at(wall))
        this.audioAt ??= t
        // Fill holes, for example after the sound device was switched, so voice and picture stay together.
        const missing = t - (this.audioAt + this.samples / RATE * 1000)
        if (missing > 100) this.hear(new Float32Array(Math.round(missing * RATE / 1000) * 2))
        if (missing > -100) this.hear(planes(d))
      }
      d.close()
    }
  }
  /** `data` is the left channel followed by the right one. */
  private hear(data: Float32Array<ArrayBuffer>) {
    const n = data.length / 2, a = new AudioData({ format: 'f32-planar', sampleRate: RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(this.samples / RATE * 1e6), data })
    this.audio.encode(a); a.close(); this.samples += n
  }
  pause() { if (this.state === 'recording') { this.state = 'paused'; this.heldAt = performance.now() } }
  resume() {
    if (this.state !== 'paused') return
    this.resumedAt = performance.now(); this.held += this.resumedAt - this.heldAt!; this.heldAt = null
    // A fresh start for the picture after each pause also makes later trimming there cheap.
    this.lastKey = -Infinity; this.state = 'recording'
  }

  private emit(all: boolean) {
    if (!this.header || !this.blocks.length) return
    // Write only what both tracks have reached, so pieces stay in time order. One silent track must not hold up the other.
    const ready = all ? Infinity : Math.max(Math.min(this.last[1], this.last[2]), Math.max(this.last[1], this.last[2]) - 1500)
    this.blocks.sort((a, b) => a.t - b.t)
    const n = this.blocks.findIndex(b => b.t > ready), out = this.blocks.splice(0, n < 0 ? this.blocks.length : n)
    if (!out.length) return
    const piece = cluster(out), parts: Uint8Array[] = [piece]
    for (const b of out) if (b.track === 1 && b.key) this.keys.push({ t: Math.max(0, Math.round(b.t)), at: this.size })
    this.size += piece.length
    if (!this.wrote) { this.wrote = true; parts.unshift(this.header()) }
    this.ondataavailable?.({ data: new Blob(parts as BlobPart[], { type: this.mimeType }) })
  }
  /**
   * Adds the length and an index. Without a length Chrome jumps only to key pictures, one every two seconds, so the picture
   * was wrong or missing. The index saves reading through a long recording. The server needs neither: it rebuilds the file.
   */
  playable(file: Blob) {
    if (!this.header) return file
    const list = (extra: number) => el(0x1c53bb6b, ...this.keys.map(k => el(0xbb, el(0xb3, uint(k.t)), el(0xb7, el(0xf7, [1]), el(0xf1, uint(k.at + extra, 8))))))
    const start = this.header(Math.max(this.last[1] + 1000 / FPS, this.last[2] + 20)), cues = list(start.length - segmentStart(start) + list(0).length)
    return new Blob([start as BlobPart, cues as BlobPart, file.slice(this.header().length)], { type: file.type })
  }
  async flush() {
    if (this.heldAt !== null || this.endAt !== null) await this.drain(this.endAt ?? this.heldAt!)
    await Promise.all([this.video, this.audio].map(e => e.state === 'configured' ? e.flush().catch(() => {}) : undefined))
    this.emit(true)
  }
  async stop() {
    if (this.state === 'inactive') return
    this.endAt = this.heldAt ?? performance.now(); this.state = 'inactive'; clearInterval(this.timer)
    await this.flush()
    this.tracks.forEach(t => t.stop())
    for (const e of [this.video, this.audio]) if (e.state !== 'closed') e.close()
    this.onstop?.()
  }
}
function planes(d: AudioData) {
  const n = d.numberOfFrames, out = new Float32Array(n * 2)
  d.copyTo(out.subarray(0, n), { planeIndex: 0, format: 'f32-planar' })
  if (d.numberOfChannels > 1) d.copyTo(out.subarray(n), { planeIndex: 1, format: 'f32-planar' }); else out.copyWithin(n, 0, n)
  return out
}

/** Every other browser: the built-in recorder. */
export class BuiltInRecorder implements MediaSink {
  ondataavailable: MediaSink['ondataavailable'] = null
  onstop: MediaSink['onstop'] = null
  onerror: MediaSink['onerror'] = null
  private mr: MediaRecorder
  constructor(video: MediaStreamTrack, audio: MediaStreamTrack, options: MediaRecorderOptions) {
    this.mr = new MediaRecorder(new MediaStream([video, audio]), options)
    this.mr.ondataavailable = e => this.ondataavailable?.(e)
    this.mr.onstop = () => this.onstop?.()
    this.mr.onerror = e => this.onerror?.({ error: (e as any).error })
  }
  playable(file: Blob) { return file }
  get mimeType() { return this.mr.mimeType }
  get state() { return this.mr.state }
  start(slice: number) { this.mr.start(slice) }
  pause() { this.mr.pause() }
  resume() { this.mr.resume() }
  flush() { return new Promise<void>(r => { this.mr.addEventListener('dataavailable', () => r(), { once: true }); this.mr.requestData() }) }
  stop() { this.mr.stop() }
}

/* ---------- Matroska, only what is needed ---------- */
const bytes = (...p: (number[] | Uint8Array)[]) => { const out = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { out.set(x, i); i += x.length } return out }
const uint = (n: number, size = 0) => { const out: number[] = []; do { out.unshift(n % 256); n = Math.floor(n / 256) } while (n > 0); while (out.length < size) out.unshift(0); return out }
const float = (n: number) => new Uint8Array(new Float64Array([n]).buffer).reverse()
const text = (s: string) => new TextEncoder().encode(s)
/** An element: its id, its size (always eight bytes here), its content. */
const el = (id: number, ...content: (number[] | Uint8Array)[]) => { const body = bytes(...content), size = uint(body.length, 8); size[0] = 1; return bytes(uint(id), size, body) }

function head(c: VideoEncoderConfig, d: VideoDecoderConfig, length?: number) {
  const desc = d.description!, avcc = ArrayBuffer.isView(desc) ? new Uint8Array(desc.buffer, desc.byteOffset, desc.byteLength) : new Uint8Array(desc as ArrayBuffer)
  const cs = d.colorSpace, matrix = { bt709: 1, smpte170m: 6, bt470bg: 5, rgb: 0 }[cs?.matrix as string] ?? 1, curve = { bt709: 1, smpte170m: 6, 'iec61966-2-1': 13 }[cs?.transfer as string] ?? 1, prim = { bt709: 1, bt470bg: 5, smpte170m: 6 }[cs?.primaries as string] ?? 1
  const opus = bytes(text('OpusHead'), [1, 2, 312 & 255, 312 >> 8], uint(RATE, 4).reverse(), [0, 0, 0])
  return bytes(
    el(0x1a45dfa3, el(0x4286, [1]), el(0x42f7, [1]), el(0x42f2, [4]), el(0x42f3, [8]), el(0x4282, text('matroska')), el(0x4287, [4]), el(0x4285, [2])),
    // The segment's size is unknown while recording, which the format allows for exactly this case.
    uint(0x18538067), [1, 255, 255, 255, 255, 255, 255, 255],
    el(0x1549a966, el(0x2ad7b1, uint(1_000_000)), ...(length ? [el(0x4489, float(length))] : []), el(0x4d80, text('Ideoz')), el(0x5741, text('Ideoz'))),
    el(0x1654ae6b,
      el(0xae, el(0xd7, [1]), el(0x73c5, [1]), el(0x83, [1]), el(0x9c, [0]), el(0x86, text('V_MPEG4/ISO/AVC')), el(0x63a2, avcc),
        el(0xe0, el(0xb0, uint(c.width)), el(0xba, uint(c.height)), el(0x55b0, el(0x55b1, [matrix]), el(0x55b9, [cs?.fullRange ? 2 : 1]), el(0x55ba, [curve]), el(0x55bb, [prim])))),
      el(0xae, el(0xd7, [2]), el(0x73c5, [2]), el(0x83, [2]), el(0x9c, [0]), el(0x86, text('A_OPUS')), el(0x63a2, opus), el(0x56aa, uint(6_500_000)), el(0x56bb, uint(80_000_000)),
        el(0xe1, el(0xb5, float(RATE)), el(0x9f, [2])))),
  )
}
/** Positions in a Matroska file count from here: after the first element, and the segment's own id and size. */
const segmentStart = (header: Uint8Array) => 12 + Number(new DataView(header.buffer, header.byteOffset + 4, 8).getBigUint64(0) & 0xffffffffffffffn) + 12
function cluster(blocks: Block[]) {
  const base = Math.max(0, Math.floor(blocks[0].t))
  return el(0x1f43b675, el(0xe7, uint(base)), ...blocks.map(b => { const t = Math.max(0, Math.round(b.t) - base); return el(0xa3, [0x80 | b.track, t >> 8 & 255, t & 255, b.key ? 0x80 : 0], b.data) }))
}
