import express, { type NextFunction, type Request, type Response } from 'express'
import fs from 'node:fs'
import path from 'node:path'
import { DATA, HOST, PORT, PUBLIC_URL, WEB_DIST, videoFile } from './config.ts'
import { get, run } from './db.ts'
import { HttpError, identify, sameOrigin } from './auth.ts'
import { api, attachment, gateFor, partOf, visibleVideo } from './api.ts'
import * as media from './media.ts'
import { spokenLength } from '../shared/format.ts'

const app = express()
app.disable('x-powered-by')
if (PUBLIC_URL) app.set('trust proxy', 1)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  if (!req.path.startsWith('/embed/')) res.setHeader('Content-Security-Policy', "frame-ancestors 'self'")
  next()
})
app.use(['/api', '/media'], identify, sameOrigin)
app.use('/api', (_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next() })

const baseUrl = (req: Request) => PUBLIC_URL ?? `${req.protocol}://${req.get('host')}`
app.get('/api/oembed', (req, res) => {
  const id = String(req.query.url ?? '').match(/\/(?:share|embed)\/([0-9a-f]{32})/)?.[1]
  const v = id && get('SELECT * FROM videos WHERE id=?', id)
  if (!v || gateFor(v, { user: null, viewer: '' } as any)) throw new HttpError(404, 'This video is not public.')
  const b = baseUrl(req)
  res.json({
    version: '1.0', type: 'video', provider_name: 'Ideoz', provider_url: b, title: v.title, width: v.width, height: v.height, duration: v.duration,
    thumbnail_url: `${b}/media/${v.id}/thumb.jpg`, thumbnail_width: 1280, thumbnail_height: Math.round(1280 * v.height / (v.width || 1)),
    html: `<iframe src="${b}/embed/${v.id}" width="${v.width}" height="${v.height}" frameborder="0" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe>`,
  })
})
app.use('/api', api)
app.use('/api', () => { throw new HttpError(404, 'Not found.') })

/* ---------- video and picture files ---------- */
app.get('/media/avatar/:id', (req, res) => {
  if (!/^[0-9a-f]{32}$/.test(req.params.id)) throw new HttpError(404, 'Not found.')
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
  res.sendFile(path.join(DATA, 'avatars', `${req.params.id}.jpg`), { dotfiles: 'allow' })
})
const send = (res: Response, file: string, type: string, next: NextFunction, cache = 'private, max-age=86400') =>
  res.sendFile(file, { dotfiles: 'allow', headers: { 'Content-Type': type, 'Cache-Control': cache } }, e => {
    // The viewer closing the tab mid-stream is normal, not an error.
    if (e && !res.headersSent) next(new HttpError(404, 'This file is not ready yet.'))
  })
app.get('/media/:id/video.mp4', (req, res, next) => { const v = visibleVideo(req); send(res, videoFile(v.id, media.publishedName(v)), 'video/mp4', next, 'private, no-cache') })
app.get('/media/:id/download', (req, res, next) => {
  const v = visibleVideo(req)
  if (v.owner_id !== req.user?.id && !JSON.parse(v.settings).downloads) throw new HttpError(403, 'Downloads are turned off for this video.')
  attachment(res, v.title, 'mp4')
  send(res, videoFile(v.id, media.publishedName(v)), 'video/mp4', next)
})
app.get('/media/:id/part/:src', (req, res, next) => {
  const v = visibleVideo(req)
  if (v.owner_id !== req.user?.id) throw new HttpError(403, 'Only the owner can open this.')
  send(res, media.partPath(v.id, partOf(v, req.params.src)), 'video/mp4', next)
})
for (const [name, type] of [['thumb.jpg', 'image/jpeg'], ['preview.webp', 'image/webp'], ['sprite.jpg', 'image/jpeg']]) {
  app.get(`/media/:id/${name}`, (req, res, next) => { const v = visibleVideo(req, String((req.params as any).id)); send(res, videoFile(v.id, name), type, next) })
}

/* ---------- the website itself ---------- */
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
app.use(express.static(WEB_DIST, { index: false, setHeaders: (res, p) => { if (/[\\/]assets[\\/]/.test(p)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable') } }))
app.get(/.*/, (req, res) => {
  const index = path.join(WEB_DIST, 'index.html')
  if (!fs.existsSync(index)) return void res.status(503).type('text/plain').send('The site has not been built yet. Run: npm start')
  let html = fs.readFileSync(index, 'utf8')
  const id = req.path.match(/^\/(?:share|embed)\/([0-9a-f]{32})$/)?.[1]
  const v = id && get('SELECT * FROM videos WHERE id=?', id)
  if (id) {
    // Link previews in chat apps. Private videos reveal nothing.
    const open = v && !gateFor(v, { user: null, viewer: '' } as any), b = baseUrl(req)
    const tags = ['<meta name="robots" content="noindex">']
    if (open) {
      tags.push(`<title>${esc(v.title)}</title>`, `<meta property="og:title" content="${esc(v.title)}">`, `<meta property="og:site_name" content="Ideoz">`,
        `<meta property="og:description" content="${esc(v.description || `${spokenLength(v.duration)} video`)}">`, `<meta property="og:type" content="video.other">`,
        `<meta property="og:url" content="${b}/share/${v.id}">`, `<meta property="og:image" content="${b}/media/${v.id}/thumb.jpg">`,
        `<meta property="og:video" content="${b}/embed/${v.id}">`, `<meta property="og:video:type" content="text/html">`,
        `<meta property="og:video:width" content="${v.width}">`, `<meta property="og:video:height" content="${v.height}">`, `<meta name="twitter:card" content="summary_large_image">`,
        `<link rel="alternate" type="application/json+oembed" href="${b}/api/oembed?url=${encodeURIComponent(`${b}/share/${v.id}`)}">`)
      html = html.replace(/<title>.*?<\/title>/, '')
    }
    html = html.replace('</head>', () => tags.join('') + '</head>')
  }
  res.setHeader('Cache-Control', 'no-cache')
  res.type('html').send(html)
})

app.use((e: any, _req: Request, res: Response, _next: NextFunction) => {
  if (res.headersSent) return void res.end()
  const status = e instanceof HttpError ? e.status : e.status ?? 500
  if (status >= 500) console.error(e)
  res.status(status).json({ error: status >= 500 ? 'Something went wrong on the server. Try again.' : e instanceof HttpError ? e.message : 'The request could not be read.', code: e.code })
})

run('DELETE FROM sessions WHERE expires_at<?', Date.now())
const server = app.listen(PORT, HOST, async () => {
  console.log(`Ideoz is running at ${PUBLIC_URL ?? `http://localhost:${PORT}`}`)
  if (!(await media.capabilities()).ffmpeg) console.warn('FFmpeg was not found. Recordings cannot be processed until it is installed (winget install Gyan.FFmpeg).')
  media.resume()
})
server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Ideoz may already be running: open http://localhost:${PORT}` : e)
  process.exit(1)
})
// Long uploads over slow connections must not be cut off.
server.requestTimeout = 0
