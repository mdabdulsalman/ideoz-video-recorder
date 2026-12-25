import path from 'node:path'
import fs from 'node:fs'

export const ROOT = path.resolve(import.meta.dirname, '..')
export const DATA = path.resolve(process.env.DATA_DIR ?? path.join(ROOT, 'data'))
export const PORT = Number(process.env.PORT ?? 4000)
export const HOST = process.env.HOST ?? '127.0.0.1'
/** Set when the site is reached through a public https address, so links and cookies are right. */
export const PUBLIC_URL = process.env.PUBLIC_URL?.replace(/\/$/, '') ?? null
export const WEB_DIST = path.join(ROOT, 'web', 'dist')
export const FFMPEG = process.env.FFMPEG_PATH ?? 'ffmpeg'
export const FFPROBE = process.env.FFPROBE_PATH ?? 'ffprobe'
export const WHISPER_URL = process.env.WHISPER_MODEL_URL
  ?? 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin'

for (const d of ['videos', 'avatars', 'models']) fs.mkdirSync(path.join(DATA, d), { recursive: true })

export const videoDir = (id: string) => path.join(DATA, 'videos', id)
export const videoFile = (id: string, name: string) => path.join(DATA, 'videos', id, name)
export const MODEL_FILE = path.join(DATA, 'models', 'whisper.bin')
