import { spawn } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import { Readable } from 'node:stream'
import { DATA, FFMPEG, FFPROBE, MODEL_FILE, WHISPER_URL, videoDir, videoFile } from './config.ts'
import { all, db, get, kvGet, kvSet, patch, run } from './db.ts'
import { clipsFromCuts, isUntouched, remapTime, totalLength } from '../shared/edl.ts'
import { parseSrt } from '../shared/format.ts'
import type { Clip, Segment } from '../shared/types.ts'

interface ExecOptions { onOut?: (s: string) => void; onErr?: (s: string) => void; binary?: (b: Buffer) => void; low?: boolean }
const children = new Set<ReturnType<typeof spawn>>()

function exec(cmd: string, args: string[], o: ExecOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: DATA, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    children.add(p)
    let out = '', err = ''
    p.stdout.on('data', (b: Buffer) => { if (o.binary) o.binary(b); else { const s = b.toString(); out += s; o.onOut?.(s) } })
    p.stderr.on('data', (b: Buffer) => { const s = b.toString(); err = (err + s).slice(-20000); o.onErr?.(s) })
    p.on('error', e => { children.delete(p); reject(e) })
    p.on('close', code => {
      children.delete(p)
      if (code === 0) resolve(out)
      else reject(new Error(err.trim().split('\n').slice(-3).join(' ').slice(0, 400) || `${cmd} exited with ${code}`))
    })
  })
}
process.on('exit', () => children.forEach(c => c.kill()))

const ff = (args: string[], o?: ExecOptions) => exec(FFMPEG, ['-hide_banner', '-nostdin', '-y', '-loglevel', 'error', ...args], o)
/** ffmpeg runs inside the data folder, so every path it sees is short and free of drive letters. */
const rel = (id: string, name: string) => `videos/${id}/${name}`

let ffmpegOk: Promise<{ ffmpeg: boolean; whisper: boolean }> | null = null
export function capabilities() {
  return ffmpegOk ??= exec(FFMPEG, ['-hide_banner', '-filters'])
    .then(s => ({ ffmpeg: true, whisper: /\bwhisper\b/.test(s) }), () => { ffmpegOk = null; return { ffmpeg: false, whisper: false } })
}

export interface Probe { duration: number; width: number; height: number; vcodec: string | null; pix: string; acodec: string | null }
export async function probe(relPath: string): Promise<Probe> {
  const j = JSON.parse(await exec(FFPROBE, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', relPath]))
  const v = j.streams.find((s: any) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const a = j.streams.find((s: any) => s.codec_type === 'audio')
  const turned = Math.abs(Number(v?.side_data_list?.find((d: any) => d.rotation !== undefined)?.rotation ?? 0)) % 180 === 90
  return {
    duration: Number(j.format.duration) || Number(v?.duration) || 0,
    width: (turned ? v?.height : v?.width) ?? 0, height: (turned ? v?.width : v?.height) ?? 0,
    vcodec: v?.codec_name ?? null, pix: v?.pix_fmt ?? '', acodec: a?.codec_name ?? null,
  }
}

/* ---------- job queues ---------- */
function makeQueue(limit: number) {
  const waiting: (() => Promise<void>)[] = []
  let active = 0
  const next = () => {
    while (active < limit && waiting.length) {
      active++
      waiting.shift()!().catch(e => console.error('[job]', e)).finally(() => { active--; next() })
    }
  }
  return (job: () => Promise<void>) => { waiting.push(job); next() }
}
const videoQueue = makeQueue(2)
const speechQueue = makeQueue(1)

const setProgress = (id: string, p: number) => run('UPDATE videos SET progress=? WHERE id=?', Math.min(0.99, p), id)
const progressReader = (id: string, total: number, from: number, to: number) => (s: string) => {
  const m = [...s.matchAll(/out_time_us=(\d+)/g)].at(-1)
  if (m && total > 0) setProgress(id, from + (to - from) * Math.min(1, Number(m[1]) / 1e6 / total))
}

export const publishedName = (v: { edl: string | null; version: number }) => v.edl ? `v${v.version}.mp4` : 'original.mp4'
const partName = (videoId: string, src: string) => src === videoId ? 'original.mp4' : `part-${src}.mp4`
export const partPath = (videoId: string, src: string) => videoFile(videoId, partName(videoId, src))

async function replaceFile(from: string, to: string) {
  for (let i = 0; ; i++) {
    try { return await fsp.rename(from, to) } catch (e) {
      if (i >= 8) throw e
      await new Promise(r => setTimeout(r, 120 * (i + 1)))
    }
  }
}
const remove = (p: string) => fsp.rm(p, { force: true, recursive: true, maxRetries: 6, retryDelay: 200 }).catch(() => {})

const X264 = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-g', '60']
const AAC = ['-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2']

/* ---------- finishing a recording or upload ---------- */
export function enqueueFinalize(id: string, cuts: { start: number; end: number }[] = []) {
  patch('videos', id, { status: 'processing', progress: 0, error: null, updated_at: Date.now() })
  if (cuts.length) kvSet(`cuts:${id}`, JSON.stringify(cuts))
  videoQueue(() => finalize(id).catch(e => fail(id, e)))
}

function fail(id: string, e: unknown) {
  console.error(`[video ${id}]`, e)
  const msg = String((e as Error).message ?? e)
  run('UPDATE videos SET status=?, error=? WHERE id=?', 'failed', /ENOENT/.test(msg) && /spawn/.test(msg) ? 'FFmpeg is not installed on the server.' : msg, id)
}

async function finalize(id: string) {
  if (!get('SELECT id FROM videos WHERE id=?', id)) return
  const src = rel(id, 'source'), out = videoFile(id, 'original.mp4')
  if (!fs.existsSync(out)) {
    const p = await probe(src)
    if (!p.vcodec) throw new Error('This file has no video in it.')
    const copy = p.vcodec === 'h264' && (p.pix === 'yuv420p' || p.pix === 'yuvj420p')
    const even = 'scale=trunc(iw/2)*2:trunc(ih/2)*2'
    const guess = p.duration || Number(get('SELECT original_duration d FROM videos WHERE id=?', id)?.d ?? 0)
    await ff(['-fflags', '+genpts', '-i', src, '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1', '-sn', '-dn',
      ...(copy ? ['-c:v', 'copy'] : ['-vf', even, '-fps_mode', 'cfr', '-r', '30', ...X264]),
      ...(p.acodec === 'aac' ? ['-c:a', 'copy'] : ['-af', 'aresample=async=1:first_pts=0', ...AAC]),
      '-movflags', '+faststart', '-progress', 'pipe:1', '-f', 'mp4', rel(id, 'original.tmp')],
      { onOut: progressReader(id, guess, 0, 0.6) })
    await replaceFile(videoFile(id, 'original.tmp'), out)
  }
  const o = await probe(rel(id, 'original.mp4'))
  if (o.duration <= 0) throw new Error('The recording is empty.')
  patch('videos', id, { original_duration: o.duration, width: o.width, height: o.height, has_audio: o.acodec ? 1 : 0 })
  const cuts = JSON.parse(kvGet(`cuts:${id}`) ?? '[]')
  const clips = clipsFromCuts(id, o.duration, cuts)
  const edited = cuts.length > 0 && clips.length > 0 && !isUntouched(clips, id, o.duration)
  await publish(id, edited ? clips : null, 0.6)
  run('DELETE FROM kv WHERE key=?', `cuts:${id}`)
  await remove(videoFile(id, 'source'))
  if (o.acodec) enqueueTranscript(id)
}

/* ---------- edits ---------- */
export function enqueueEdit(id: string, clips: Clip[] | null) {
  patch('videos', id, { status: 'processing', progress: 0, error: null })
  kvSet(`edit:${id}`, JSON.stringify(clips))
  videoQueue(async () => {
    try { await publish(id, clips, 0) } catch (e) {
      // The previous version is still on disk, so a failed edit puts the video back as it was.
      console.error(`[edit ${id}]`, e)
      run("UPDATE videos SET status='ready', error=? WHERE id=?", 'Your last edit could not be saved, so the previous version is still showing.', id)
    }
    run('DELETE FROM kv WHERE key=?', `edit:${id}`)
  })
}

async function publish(id: string, clips: Clip[] | null, from: number) {
  const v = get('SELECT * FROM videos WHERE id=?', id)
  if (!v) return
  const version = v.version + 1
  const before: Clip[] = v.edl ? JSON.parse(v.edl) : [{ src: id, start: 0, end: v.original_duration }]
  let file = 'original.mp4', duration = v.original_duration as number
  if (clips) {
    file = `v${version}.mp4`
    await render(id, clips, v.width, v.height, file, p => setProgress(id, from + (0.9 - from) * p))
    duration = (await probe(rel(id, file))).duration
  }
  if (!v.custom_thumb) await makeThumb(id, file, Math.min(1, duration / 2))
  const size = (await fsp.stat(videoFile(id, file))).size
  db.exec('BEGIN')
  try {
    if (v.edl || clips) moveMarkers(id, before, clips ?? [{ src: id, start: 0, end: v.original_duration }])
    patch('videos', id, { edl: clips ? JSON.stringify(clips) : null, version, duration, size, status: 'ready', progress: 1, error: null, has_thumb: 1, has_preview: 0, has_sprite: 0, updated_at: Date.now() })
    db.exec('COMMIT')
  } catch (e) { db.exec('ROLLBACK'); throw e }
  if (v.edl) remove(videoFile(id, `v${v.version}.mp4`))
  videoQueue(() => makeExtras(id, file, duration, version).catch(e => console.error(`[extras ${id}]`, e)))
}

/** Comments, reactions and chapters stay attached to the moment they were made at. */
function moveMarkers(id: string, before: Clip[], after: Clip[]) {
  for (const table of ['comments', 'reactions']) {
    for (const r of all(`SELECT id, t FROM ${table} WHERE video_id=? AND t IS NOT NULL`, id)) {
      run(`UPDATE ${table} SET t=? WHERE id=?`, remapTime(before, after, r.t), r.id)
    }
  }
  const chapters = JSON.parse(get('SELECT chapters FROM videos WHERE id=?', id)!.chapters)
  if (chapters.length) run('UPDATE videos SET chapters=? WHERE id=?', JSON.stringify(chapters.map((c: any) => ({ ...c, t: remapTime(before, after, c.t) }))), id)
}

async function render(id: string, clips: Clip[], w: number, h: number, file: string, onProgress: (p: number) => void) {
  w = Math.max(2, w - (w % 2)); h = Math.max(2, h - (h % 2))
  const audio = new Map<string, boolean>()
  for (const src of new Set(clips.map(c => c.src))) audio.set(src, !!(await probe(rel(id, partName(id, src)))).acodec)
  const inputs: string[] = [], graph: string[] = []
  clips.forEach((c, i) => {
    const d = (c.end - c.start).toFixed(3)
    inputs.push('-ss', c.start.toFixed(3), '-t', d, '-i', rel(id, partName(id, c.src)))
    graph.push(`[${i}:v:0]setpts=PTS-STARTPTS,fps=30,scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p,tpad=stop_mode=clone:stop_duration=1,trim=duration=${d}[v${i}]`)
    graph.push(audio.get(c.src)
      ? `[${i}:a:0]asetpts=PTS-STARTPTS,aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,apad,atrim=duration=${d}[a${i}]`
      : `anullsrc=r=48000:cl=stereo,atrim=duration=${d}[a${i}]`)
  })
  graph.push(clips.map((_, i) => `[v${i}][a${i}]`).join('') + `concat=n=${clips.length}:v=1:a=1[v][a]`)
  const script = videoFile(id, 'graph.txt'), tmp = `${file}.tmp`
  await fsp.writeFile(script, graph.join(';\n'))
  const total = totalLength(clips)
  await ff([...inputs, '-/filter_complex', rel(id, 'graph.txt'), '-map', '[v]', '-map', '[a]', ...X264, ...AAC,
    '-movflags', '+faststart', '-progress', 'pipe:1', '-f', 'mp4', rel(id, tmp)], {
    onOut: s => { const m = [...s.matchAll(/out_time_us=(\d+)/g)].at(-1); if (m) onProgress(Math.min(1, Number(m[1]) / 1e6 / total)) },
  })
  await replaceFile(videoFile(id, tmp), videoFile(id, file))
  await remove(script)
}

/** Copy (or hard-link) another video's original in, so the edit survives if that video is deleted. */
export async function attachPart(id: string, src: string) {
  const to = partPath(id, src)
  if (src === id || fs.existsSync(to)) return
  const from = videoFile(src, 'original.mp4')
  await fsp.link(from, to).catch(() => fsp.copyFile(from, to))
}

/* ---------- pictures ---------- */
export async function makeThumb(id: string, file: string, t: number) {
  await ff(['-ss', Math.max(0, t).toFixed(3), '-i', rel(id, file), '-frames:v', '1', '-vf', "scale='min(1280,iw)':-2", '-q:v', '4', '-f', 'mjpeg', rel(id, 'thumb.tmp')])
  await replaceFile(videoFile(id, 'thumb.tmp'), videoFile(id, 'thumb.jpg'))
}
export async function thumbFromImage(id: string, tmpName: string) {
  await ff(['-i', rel(id, tmpName), '-frames:v', '1', '-vf', "scale='min(1280,iw)':-2", '-q:v', '4', '-f', 'mjpeg', rel(id, 'thumb.tmp')])
  await replaceFile(videoFile(id, 'thumb.tmp'), videoFile(id, 'thumb.jpg'))
}
export const avatarFromImage = (tmp: string, out: string) =>
  ff(['-i', tmp, '-frames:v', '1', '-vf', 'crop=min(iw\\,ih):min(iw\\,ih),scale=256:256', '-q:v', '4', '-f', 'mjpeg', out])

async function makeExtras(id: string, file: string, duration: number, version: number) {
  // Long videos: look only at key frames, which is many times faster and plenty for small pictures.
  const quick = duration > 90 ? ['-skip_frame', 'nokey'] : []
  await ff([...quick, '-i', rel(id, file), '-an', '-filter_complex',
    `[0:v]fps=${(100 / duration).toFixed(6)},split[a][b];` +
    `[a]scale=160:90:force_original_aspect_ratio=decrease,pad=160:90:(ow-iw)/2:(oh-ih)/2,tile=10x10[s];` +
    `[b]select='not(mod(n,4))',scale=400:-2,setpts=N/8/TB[p]`,
    '-map', '[s]', '-frames:v', '1', '-q:v', '6', '-f', 'mjpeg', rel(id, 'sprite.tmp'),
    '-map', '[p]', '-r', '8', '-c:v', 'libwebp_anim', '-quality', '50', '-loop', '0', '-f', 'webp', rel(id, 'preview.tmp')])
  if (get('SELECT version FROM videos WHERE id=?', id)?.version !== version) return
  await replaceFile(videoFile(id, 'sprite.tmp'), videoFile(id, 'sprite.jpg'))
  await replaceFile(videoFile(id, 'preview.tmp'), videoFile(id, 'preview.webp'))
  run('UPDATE videos SET has_sprite=1, has_preview=1 WHERE id=? AND version=?', id, version)
}

/* ---------- sound ---------- */
export interface Peaks { rate: number; peaks: number[] }
/** Loudness over time, 0–100, for drawing the waveform. */
export async function waveform(id: string, src: string): Promise<Peaks> {
  const cached = videoFile(id, `peaks-${src}.json`)
  if (fs.existsSync(cached)) return JSON.parse(await fsp.readFile(cached, 'utf8'))
  const p = await probe(rel(id, partName(id, src)))
  if (!p.acodec) return { rate: 1, peaks: [] }
  const rate = p.duration > 600 ? 10 : 50, per = 4000 / rate
  const peaks: number[] = []
  let max = 0, n = 0, carry: number | null = null
  await exec(FFMPEG, ['-v', 'error', '-nostdin', '-i', rel(id, partName(id, src)), '-vn', '-ac', '1', '-ar', '4000', '-f', 's16le', '-'], {
    binary: b => {
      let i = 0
      const push = (s: number) => { max = Math.max(max, Math.abs(s)); if (++n >= per) { peaks.push(max); max = 0; n = 0 } }
      if (carry !== null && b.length) { const v = carry | (b[0] << 8); push(v > 32767 ? v - 65536 : v); i = 1; carry = null }
      for (; i + 1 < b.length; i += 2) push(b.readInt16LE(i))
      if (i < b.length) carry = b[i]
    },
  })
  const top = Math.max(1500, ...peaks.length < 60000 ? peaks : [32767])
  const out = { rate, peaks: peaks.map(x => Math.round(Math.sqrt(x / top) * 100)) }
  await fsp.writeFile(cached, JSON.stringify(out))
  return out
}

export async function silences(id: string, src: string, minGap: number): Promise<{ start: number; end: number }[]> {
  let log = ''
  await exec(FFMPEG, ['-hide_banner', '-nostdin', '-nostats', '-i', rel(id, partName(id, src)), '-vn', '-af', `silencedetect=noise=-38dB:d=${minGap}`, '-f', 'null', '-'], { onErr: s => { log += s } })
  const duration = (await probe(rel(id, partName(id, src)))).duration
  const out: { start: number; end: number }[] = []
  let start: number | null = null
  for (const m of log.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    if (m[1] === 'start') start = Math.max(0, Number(m[2]))
    else if (start !== null) { out.push({ start, end: Number(m[2]) }); start = null }
  }
  if (start !== null) out.push({ start, end: duration })
  // Leave a breath either side so words are never clipped.
  return out.map(s => ({ start: s.start <= 0.05 ? 0 : s.start + 0.15, end: s.end >= duration - 0.05 ? duration : s.end - 0.15 })).filter(s => s.end - s.start > 0.2)
}

/* ---------- transcripts ---------- */
export const whisper = { state: (fs.existsSync(MODEL_FILE) ? 'ready' : 'missing') as 'missing' | 'downloading' | 'ready' | 'error', progress: 0, error: null as string | null }

export function enqueueTranscript(id: string) {
  if (whisper.state !== 'ready') return
  run(`INSERT INTO transcripts (video_id,status) VALUES (?, 'queued') ON CONFLICT(video_id) DO UPDATE SET status='queued', error=NULL`, id)
  speechQueue(async () => {
    if (!get('SELECT id FROM videos WHERE id=?', id)) return
    run("UPDATE transcripts SET status='running' WHERE video_id=?", id)
    const out = rel(id, 'speech.srt')
    const listen = (gpu: number) => ff(['-i', rel(id, 'original.mp4'), '-vn', '-af',
      `whisper=model=models/whisper.bin:language=auto:queue=10:use_gpu=${gpu}:destination=${out}:format=srt`, '-f', 'null', '-'])
    try {
      await remove(videoFile(id, 'speech.srt'))
      await listen(1).catch(async () => { await remove(videoFile(id, 'speech.srt')); await listen(0) })
      const segments: Segment[] = parseSrt(await fsp.readFile(videoFile(id, 'speech.srt'), 'utf8').catch(() => ''))
        .filter(s => !/^[[(♪*].*[\])♪*]$/.test(s.text))
      run("UPDATE transcripts SET status='ready', segments=? WHERE video_id=?", JSON.stringify(segments), id)
    } catch (e) {
      console.error(`[speech ${id}]`, e)
      run("UPDATE transcripts SET status='failed', error=? WHERE video_id=?", String((e as Error).message), id)
    } finally { await remove(videoFile(id, 'speech.srt')) }
  })
}

export async function downloadModel() {
  if (whisper.state === 'downloading' || whisper.state === 'ready') return
  Object.assign(whisper, { state: 'downloading', progress: 0, error: null })
  const tmp = MODEL_FILE + '.part'
  try {
    const res = await fetch(WHISPER_URL)
    if (!res.ok || !res.body) throw new Error(`The download site answered ${res.status}.`)
    const total = Number(res.headers.get('content-length') ?? 0)
    let got = 0, head: Buffer | null = null
    const file = fs.createWriteStream(tmp)
    for await (const chunk of Readable.fromWeb(res.body as any)) {
      head ??= Buffer.from(chunk.subarray(0, 4))
      got += chunk.length
      if (total) whisper.progress = got / total
      if (!file.write(chunk)) await new Promise(r => file.once('drain', r))
    }
    await new Promise<void>((ok, no) => file.end((e?: Error | null) => e ? no(e) : ok()))
    if (total && got !== total) throw new Error('The download was cut short. Try again.')
    if (head?.toString('latin1') !== 'lmgg') throw new Error('The downloaded file is not a speech model.')
    await replaceFile(tmp, MODEL_FILE)
    Object.assign(whisper, { state: 'ready', progress: 1 })
    for (const v of all("SELECT v.id FROM videos v LEFT JOIN transcripts t ON t.video_id=v.id WHERE v.status='ready' AND v.has_audio=1 AND t.video_id IS NULL ORDER BY v.created_at DESC")) enqueueTranscript(v.id)
  } catch (e) {
    await remove(tmp)
    Object.assign(whisper, { state: 'error', error: String((e as Error).message) })
  }
}

/* ---------- housekeeping ---------- */
export async function deleteFiles(id: string) { await remove(videoDir(id)) }

const ABANDONED_AFTER = Number(process.env.ABANDON_MS ?? 180_000)
export function finishAbandoned(now = Date.now()) {
  for (const v of all("SELECT id, chunks FROM videos WHERE status='recording' AND COALESCE(last_chunk_at, created_at) < ?", now - ABANDONED_AFTER)) finishOrDrop(v.id, v.chunks)
}
export function finishOrDrop(id: string, chunks: number) {
  if (chunks > 0) enqueueFinalize(id)
  else { run('DELETE FROM videos WHERE id=?', id); deleteFiles(id) }
}

/** Pick up whatever was in progress when the server last stopped. */
export function resume() {
  for (const v of all("SELECT id, version FROM videos WHERE status='processing'")) {
    const edit = kvGet(`edit:${v.id}`)
    if (edit !== undefined) enqueueEdit(v.id, JSON.parse(edit))
    else videoQueue(() => finalize(v.id).catch(e => fail(v.id, e)))
  }
  for (const v of all("SELECT * FROM videos WHERE status='ready' AND has_sprite=0"))
    videoQueue(() => makeExtras(v.id, publishedName(v as any), v.duration, v.version).catch(() => {}))
  for (const t of all("SELECT video_id FROM transcripts WHERE status IN ('queued','running')")) enqueueTranscript(t.video_id)
  setInterval(finishAbandoned, 30_000).unref()
}
