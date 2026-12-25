import express, { type Request, type Response } from 'express'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { DATA, videoDir, videoFile } from './config.ts'
import { all, get, insert, kvGet, kvSet, newId, patch, run, tx } from './db.ts'
import { HttpError, avatarUrl, checkPassword, endSession, hashPassword, limit, me, startSession, toUser } from './auth.ts'
import * as media from './media.ts'
import { mapSegments, totalLength, MIN_CLIP } from '../shared/edl.ts'
import { toSrt, toVtt } from '../shared/format.ts'
import { DEFAULT_SETTINGS, EMOJIS, SPEEDS, VIEW_BUCKETS } from '../shared/types.ts'
import type { Clip, Comment, Cta, Reaction, Segment, User, VideoCard, VideoDetail, VideoSettings } from '../shared/types.ts'

export const api = express.Router()
const json = express.json({ limit: '2mb' })
const raw = express.raw({ type: () => true, limit: '64mb' })

/* ---------- small helpers ---------- */
const bad = (m: string, code?: string) => new HttpError(400, m, code)
const str = (v: unknown, max: number, fallback = '') => typeof v === 'string' ? v.trim().slice(0, max) : fallback
const num = (v: unknown, fallback = 0) => typeof v === 'number' && Number.isFinite(v) ? v : fallback
const email = (v: unknown) => {
  const e = str(v, 200).toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) throw bad('That email address does not look right.')
  return e
}
const privacy = (v: unknown) => {
  if (v !== 'public' && v !== 'workspace' && v !== 'restricted') throw bad('Unknown privacy level.')
  return v
}
function cleanSettings(input: any, base: VideoSettings): VideoSettings {
  const out: any = { ...base }
  for (const k of ['comments', 'reactions', 'downloads', 'transcript', 'showViews', 'notify']) if (typeof input?.[k] === 'boolean') out[k] = input[k]
  if (SPEEDS.includes(input?.speed)) out.speed = input.speed
  if (['none', 'ask', 'require'].includes(input?.emailGate)) out.emailGate = input.emailGate
  return out
}
const settingsOf = (v: any): VideoSettings => ({ ...DEFAULT_SETTINGS, ...JSON.parse(v.settings) })
const safeUrl = (u: unknown) => {
  let s = str(u, 2000)
  if (s && !/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`
  try { const p = new URL(s); if (['http:', 'https:', 'mailto:'].includes(p.protocol)) return p.href } catch {}
  throw bad('That link does not look right. It should start with https://')
}

/* ---------- who may see what ---------- */
type Gate = 'login' | 'private' | 'password' | 'email'
export function gateFor(v: any, req: Request): Gate | null {
  if (req.user?.id === v.owner_id) return null
  if (v.privacy === 'workspace' && !req.user) return 'login'
  if (v.privacy === 'restricted') {
    if (!req.user) return 'login'
    if (!get('SELECT 1 FROM shares WHERE video_id=? AND email=?', v.id, req.user.email)) return 'private'
  }
  if (v.password && !get("SELECT 1 FROM grants WHERE video_id=? AND viewer=? AND kind='password'", v.id, req.viewer)) return 'password'
  if (!req.user && settingsOf(v).emailGate === 'require' && !get("SELECT 1 FROM grants WHERE video_id=? AND viewer=? AND kind='email'", v.id, req.viewer)) return 'email'
  return null
}
export function visibleVideo(req: Request, id = String(req.params.id)): any {
  const v = get('SELECT * FROM videos WHERE id=?', id)
  if (!v) throw new HttpError(404, 'This video does not exist, or it was deleted.', 'missing')
  const gate = gateFor(v, req)
  if (gate) throw new HttpError(gate === 'login' ? 401 : 403, {
    login: 'Sign in to watch this video.', private: 'Only people it was shared with can watch this video.',
    password: 'This video needs a password.', email: 'Enter your email to watch this video.',
  }[gate], gate)
  return v
}
function ownVideo(req: Request, id = String(req.params.id)): any {
  const u = me(req), v = get('SELECT * FROM videos WHERE id=?', id)
  if (!v || (v.owner_id !== u.id && gateFor(v, req))) throw new HttpError(404, 'This video does not exist, or it was deleted.', 'missing')
  if (v.owner_id !== u.id) throw new HttpError(403, 'Only the owner can change this video.')
  return v
}

/* ---------- shapes sent to the browser ---------- */
const CARD = `SELECT v.*, u.name owner_name, u.avatar owner_avatar,
  (SELECT COUNT(*) FROM views x WHERE x.video_id=v.id AND x.counted=1) n_views,
  (SELECT COUNT(*) FROM comments x WHERE x.video_id=v.id) n_comments,
  (SELECT COUNT(*) FROM reactions x WHERE x.video_id=v.id) n_reactions,
  EXISTS (SELECT 1 FROM watch_later w WHERE w.video_id=v.id AND w.user_id=?) later
  FROM videos v JOIN users u ON u.id=v.owner_id`
function toCard(v: any, user: User | null): VideoCard {
  const mine = v.owner_id === user?.id
  return {
    id: v.id, title: v.title, status: v.status, progress: v.progress, duration: v.duration, createdAt: v.created_at,
    privacy: v.privacy, hasPassword: !!v.password, owner: { id: v.owner_id, name: v.owner_name, avatar: avatarUrl({ id: v.owner_id, avatar: v.owner_avatar }) },
    mine, folderId: mine ? v.folder_id : null, archived: !!v.archived_at,
    views: v.n_views, comments: v.n_comments, reactions: v.n_reactions, version: v.version,
    hasThumb: !!v.has_thumb, hasPreview: !!v.has_preview, watchLater: !!v.later, tags: JSON.parse(v.tags),
  }
}
export const clipsOf = (v: any): Clip[] => v.edl ? JSON.parse(v.edl) : [{ src: v.id, start: 0, end: v.original_duration }]
function sourceSegments(src: string): Segment[] {
  const t = get('SELECT segments FROM transcripts WHERE video_id=?', src)
  return t ? JSON.parse(t.segments) : []
}
function partInfo(videoId: string, src: string) {
  const live = get('SELECT title, original_duration, has_audio FROM videos WHERE id=?', src)
  let saved: any = {}
  try { saved = JSON.parse(fs.readFileSync(videoFile(videoId, `part-${src}.json`), 'utf8')) } catch {}
  const segments = sourceSegments(src)
  return {
    title: live?.title ?? saved.title ?? 'Deleted video', duration: live?.original_duration ?? saved.duration ?? 0,
    hasAudio: !!(live?.has_audio ?? saved.hasAudio), segments: segments.length ? segments : saved.segments ?? [],
  }
}
export function outputSegments(v: any): Segment[] {
  const clips = clipsOf(v)
  return mapSegments(clips, Object.fromEntries([...new Set(clips.map(c => c.src))].map(s => [s, partInfo(v.id, s).segments])))
}
const listComments = (id: string, req: Request): Comment[] =>
  all('SELECT c.*, u.name uname, u.avatar uavatar FROM comments c LEFT JOIN users u ON u.id=c.user_id WHERE c.video_id=? ORDER BY c.created_at', id).map(c => ({
    id: c.id, parentId: c.parent_id, author: c.uname ?? c.name, authorId: c.user_id, avatar: c.user_id ? avatarUrl({ id: c.user_id, avatar: c.uavatar }) : null,
    t: c.t, body: c.body, createdAt: c.created_at, edited: !!c.edited_at, mine: isMine(c, req),
  }))
const listReactions = (id: string, req: Request): Reaction[] =>
  all('SELECT r.*, u.name uname FROM reactions r LEFT JOIN users u ON u.id=r.user_id WHERE r.video_id=? ORDER BY r.created_at DESC LIMIT 500', id).map(r => ({
    id: r.id, emoji: r.emoji, t: r.t, author: r.uname ?? r.name, mine: isMine(r, req),
  }))
const isMine = (row: any, req: Request) => req.user ? row.user_id === req.user.id : !row.user_id && row.viewer === req.viewer

function detail(id: string, req: Request): VideoDetail {
  const v = get(`${CARD} WHERE v.id=?`, req.user?.id ?? '', id)!
  const settings = settingsOf(v), card = toCard(v, req.user), mine = card.mine
  const t = get('SELECT status, error FROM transcripts WHERE video_id=?', id)
  const segments = settings.transcript || mine ? outputSegments(v) : []
  return {
    ...card, views: mine || settings.showViews ? card.views : -1,
    description: v.description, width: v.width, height: v.height, size: v.size, settings, cta: v.cta ? JSON.parse(v.cta) : null,
    chapters: JSON.parse(v.chapters), hasAudio: !!v.has_audio, hasSprite: !!v.has_sprite, edited: !!v.edl, error: mine ? v.error : v.status === 'failed' ? 'This video could not be processed.' : null,
    commentList: settings.comments ? listComments(id, req) : [], reactionList: settings.reactions ? listReactions(id, req) : [],
    transcript: { status: segments.length ? 'ready' : t && (settings.transcript || mine) ? t.status : 'none', segments, error: mine ? t?.error : null },
    sharedWith: mine ? all('SELECT email FROM shares WHERE video_id=? ORDER BY email', id).map(r => r.email) : [],
    canDownload: mine || settings.downloads,
  }
}

function notify(v: any, type: string, actor: string, body = '', t: number | null = null, to: string = v.owner_id) {
  insert('notifications', { id: newId(), user_id: to, video_id: v.id, type, actor, body: body.slice(0, 300), t, created_at: Date.now() })
}

/* ---------- accounts ---------- */
const count = () => get('SELECT COUNT(*) n FROM users')!.n as number
const workspace = () => kvGet('workspace') ?? 'My workspace'

api.get('/bootstrap', async (req, res) => {
  res.json({ user: req.user, workspace: workspace(), needsSetup: count() === 0, ...(await media.capabilities()), speech: media.whisper.state })
})
api.get('/invite/:token', (req, res) => {
  if (req.params.token !== kvGet('invite')) throw new HttpError(404, 'This invite link is no longer valid. Ask for a new one.')
  res.json({ workspace: workspace() })
})
api.post('/auth/signup', json, async (req, res) => {
  limit(`signup:${req.ip}`, 10, 600_000)
  const first = count() === 0
  if (!first && (!req.body.invite || req.body.invite !== kvGet('invite'))) throw new HttpError(403, 'You need an invite link to join this workspace.')
  const e = email(req.body.email), name = str(req.body.name, 80), pw = String(req.body.password ?? '')
  if (!name) throw bad('Enter your name.')
  if (pw.length < 8) throw bad('Use at least 8 characters for the password.')
  if (get('SELECT 1 FROM users WHERE email=?', e)) throw bad('There is already an account with this email. Sign in instead.')
  const id = newId(), password = await hashPassword(pw)
  tx(() => {
    if (first && count() > 0) throw new HttpError(403, 'You need an invite link to join this workspace.')
    insert('users', { id, email: e, name, password, role: first ? 'admin' : 'member', created_at: Date.now() })
    if (first) kvSet('workspace', `${name.split(' ')[0]}’s workspace`)
  })
  startSession(res, id)
  res.json({ user: toUser(get('SELECT * FROM users WHERE id=?', id)) })
})
const decoy = hashPassword('not a real password')
api.post('/auth/login', json, async (req, res) => {
  const e = str(req.body.email, 200).toLowerCase()
  limit(`login:${req.ip}`, 30, 300_000); limit(`login:${e}`, 10, 300_000)
  const u = get('SELECT * FROM users WHERE email=?', e)
  const ok = await checkPassword(String(req.body.password ?? ''), u?.password ?? await decoy)
  if (!u || !ok) throw new HttpError(401, 'That email and password do not match.')
  startSession(res, u.id)
  res.json({ user: toUser(u) })
})
api.post('/auth/logout', (req, res) => { endSession(req, res); res.json({}) })
api.patch('/me', json, async (req, res) => {
  const u = me(req), b = req.body, row: any = {}
  if (b.name !== undefined) { row.name = str(b.name, 80); if (!row.name) throw bad('Enter your name.') }
  if (b.defaults) row.defaults = JSON.stringify(cleanSettings(b.defaults, u.defaults))
  if (b.defaultPrivacy) row.default_privacy = privacy(b.defaultPrivacy)
  if (b.password !== undefined) {
    limit(`pw:${u.id}`, 10, 300_000)
    if (!await checkPassword(String(b.currentPassword ?? ''), get('SELECT password FROM users WHERE id=?', u.id)!.password)) throw bad('Your current password is not right.')
    if (String(b.password).length < 8) throw bad('Use at least 8 characters for the password.')
    row.password = await hashPassword(String(b.password))
    run('DELETE FROM sessions WHERE user_id=?', u.id)
  }
  patch('users', u.id, row)
  if (row.password) startSession(res, u.id)
  res.json({ user: toUser(get('SELECT * FROM users WHERE id=?', u.id)) })
})
api.put('/me/avatar', raw, async (req, res) => {
  const u = me(req), tmp = `avatars/${u.id}.tmp`
  if (!Buffer.isBuffer(req.body) || !req.body.length) {
    patch('users', u.id, { avatar: null })
  } else {
    await fsp.writeFile(path.join(DATA, tmp), req.body)
    try { await media.avatarFromImage(tmp, `avatars/${u.id}.jpg`) } catch { throw bad('That file is not a picture we can read.') } finally { await fsp.rm(path.join(DATA, tmp), { force: true }) }
    patch('users', u.id, { avatar: newId(4) })
  }
  res.json({ user: toUser(get('SELECT * FROM users WHERE id=?', u.id)) })
})

/* ---------- team ---------- */
const admin = (req: Request) => { const u = me(req); if (u.role !== 'admin') throw new HttpError(403, 'Only the workspace admin can do this.'); return u }
api.get('/team', (req, res) => {
  const u = me(req)
  res.json({
    workspace: workspace(), invite: u.role === 'admin' ? kvGet('invite') ?? null : null,
    members: all('SELECT id, name, email, avatar, role FROM users ORDER BY created_at').map(m => ({ ...m, avatar: avatarUrl(m as any) })),
  })
})
api.patch('/team', json, (req, res) => { admin(req); const n = str(req.body.workspace, 80); if (!n) throw bad('Enter a workspace name.'); kvSet('workspace', n); res.json({}) })
api.post('/team/invite', (req, res) => { admin(req); const t = newId(12); kvSet('invite', t); res.json({ invite: t }) })
api.delete('/team/invite', (req, res) => { admin(req); run("DELETE FROM kv WHERE key='invite'"); res.json({}) })
api.delete('/team/:id', async (req, res) => {
  const u = admin(req), id = String(req.params.id)
  if (id === u.id) throw bad('You cannot remove yourself.')
  const vids = all('SELECT id FROM videos WHERE owner_id=?', id)
  run('DELETE FROM users WHERE id=?', id)
  for (const v of vids) await media.deleteFiles(v.id)
  res.json({})
})
api.get('/speech', async (req, res) => { me(req); res.json({ ...media.whisper, supported: (await media.capabilities()).whisper }) })
api.post('/speech/download', (req, res) => { admin(req); media.downloadModel(); res.json({}) })

/* ---------- folders ---------- */
api.get('/folders', (req, res) => {
  res.json(all('SELECT f.id, f.name, f.created_at createdAt, (SELECT COUNT(*) FROM videos v WHERE v.folder_id=f.id AND v.archived_at IS NULL) count FROM folders f WHERE owner_id=? ORDER BY name COLLATE NOCASE', me(req).id))
})
const folderName = (v: unknown) => { const n = str(v, 80); if (!n) throw bad('Give the folder a name.'); return n }
const ownFolder = (req: Request, id: string) => { if (!get('SELECT 1 FROM folders WHERE id=? AND owner_id=?', id, me(req).id)) throw new HttpError(404, 'That folder no longer exists.') }
api.post('/folders', json, (req, res) => {
  const f = { id: newId(8), owner_id: me(req).id, name: folderName(req.body.name), created_at: Date.now() }
  insert('folders', f); res.json({ id: f.id, name: f.name, createdAt: f.created_at, count: 0 })
})
api.patch('/folders/:id', json, (req, res) => { ownFolder(req, String(req.params.id)); patch('folders', String(req.params.id), { name: folderName(req.body.name) }); res.json({}) })
api.delete('/folders/:id', (req, res) => { ownFolder(req, String(req.params.id)); run('DELETE FROM folders WHERE id=?', String(req.params.id)); res.json({}) })

/* ---------- lists ---------- */
api.get('/videos', (req, res) => {
  const u = me(req), q = str(req.query.q, 100), view = str(req.query.view, 20, 'library'), folder = str(req.query.folder, 40)
  const where: string[] = [], p: any[] = [u.id]
  const seen = `(v.owner_id=? OR v.privacy='workspace' OR (v.privacy='restricted' AND EXISTS (SELECT 1 FROM shares s WHERE s.video_id=v.id AND s.email=?)))`
  if (view === 'archive') { where.push('v.owner_id=? AND v.archived_at IS NOT NULL'); p.push(u.id) }
  else if (view === 'shared') { where.push(`v.owner_id<>? AND v.archived_at IS NULL AND v.status='ready' AND ${seen}`); p.push(u.id, u.id, u.email) }
  else if (view === 'later') { where.push('EXISTS (SELECT 1 FROM watch_later w WHERE w.video_id=v.id AND w.user_id=?)'); p.push(u.id) }
  else if (view === 'history') { where.push('EXISTS (SELECT 1 FROM views x WHERE x.video_id=v.id AND x.user_id=? AND x.is_owner=0)'); p.push(u.id) }
  else if (q) { where.push(`v.archived_at IS NULL AND ${seen}`); p.push(u.id, u.email) }
  else {
    where.push('v.owner_id=? AND v.archived_at IS NULL'); p.push(u.id)
    if (folder) { where.push('v.folder_id=?'); p.push(folder) } else where.push('v.folder_id IS NULL')
  }
  if (q) {
    where.push(`(v.title LIKE ? ESCAPE '\\' OR v.description LIKE ? ESCAPE '\\' OR v.tags LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM transcripts t WHERE t.video_id=v.id AND t.segments LIKE ? ESCAPE '\\' AND (v.owner_id=? OR json_extract(v.settings,'$.transcript') IS NOT 0)))`)
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`
    p.push(like, like, like, like, u.id)
  }
  const sort = { newest: 'v.created_at DESC', oldest: 'v.created_at', views: 'n_views DESC, v.created_at DESC', title: 'v.title COLLATE NOCASE', longest: 'v.duration DESC' }[str(req.query.sort, 20)] ?? 'v.created_at DESC'
  const order = view === 'history' ? `(SELECT MAX(x.updated_at) FROM views x WHERE x.video_id=v.id AND x.user_id='${u.id}') DESC` : sort
  const rows = all(`${CARD} WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT 500`, ...p)
  // Saved or watched videos can have become private since.
  res.json(rows.filter(v => v.owner_id === u.id || !['private', 'login'].includes(gateFor(v, req) ?? '')).map(v => toCard(v, u)))
})

/* ---------- recording and upload ---------- */
function createVideo(u: User, title: string, status: string, mime: string | null) {
  const now = Date.now(), id = newId()
  insert('videos', { id, owner_id: u.id, title, status, mime, settings: JSON.stringify(u.defaults), privacy: u.defaultPrivacy, created_at: now, updated_at: now, last_chunk_at: now })
  fs.mkdirSync(videoDir(id), { recursive: true })
  return id
}
api.post('/videos', json, (req, res) => {
  const u = me(req)
  res.json({ id: createVideo(u, str(req.body.title, 200) || 'Untitled recording', 'recording', str(req.body.mime, 100)) })
})
const writing = new Map<string, Promise<unknown>>()
function inOrder<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const p = (writing.get(id) ?? Promise.resolve()).catch(() => {}).then(fn)
  writing.set(id, p)
  p.catch(() => {}).finally(() => { if (writing.get(id) === p) writing.delete(id) })
  return p
}
const recordingRow = (id: string) => {
  const v = get('SELECT * FROM videos WHERE id=?', id)!
  if (v?.status !== 'recording') throw new HttpError(409, 'This recording has already been finished.', 'finished')
  return v
}
api.put('/videos/:id/chunks/:n', raw, async (req, res) => {
  const { id } = ownVideo(req), n = Number(req.params.n)
  await inOrder(id, async () => {
    const v = recordingRow(id)
    if (n > v.chunks) throw new HttpError(409, 'A piece of the recording is missing.', 'gap')
    // A repeat of a piece we already have: the reply was lost, not the data.
    if (n < v.chunks) return
    if (Buffer.isBuffer(req.body) && req.body.length) await fsp.appendFile(videoFile(id, 'source'), req.body)
    run('UPDATE videos SET chunks=?, last_chunk_at=? WHERE id=?', n + 1, Date.now(), id)
  })
  res.json({ next: n + 1 })
})
api.post('/videos/:id/alive', (req, res) => { const v = ownVideo(req); run("UPDATE videos SET last_chunk_at=? WHERE id=? AND status='recording'", Date.now(), v.id); res.json({}) })
api.post('/videos/:id/finish', json, async (req, res) => {
  const { id } = ownVideo(req)
  await inOrder(id, async () => {
    const v = recordingRow(id)
    if (!v.chunks) throw bad('Nothing was recorded.')
    const cuts = (Array.isArray(req.body.cuts) ? req.body.cuts : []).slice(0, 200).map((c: any) => ({ start: num(c?.start), end: num(c?.end) }))
    run('UPDATE videos SET original_duration=? WHERE id=?', num(req.body.duration), id)
    media.enqueueFinalize(id, cuts)
  })
  res.json({ id })
})
// The page was closed mid-recording: keep what we have.
api.post('/videos/:id/abandon', async (req, res) => {
  const { id } = ownVideo(req)
  await inOrder(id, async () => { const v = get('SELECT * FROM videos WHERE id=?', id); if (v?.status === 'recording') media.finishOrDrop(id, v.chunks) })
  res.json({})
})
api.post('/upload', async (req, res) => {
  const u = me(req), name = str(req.query.name, 200) || 'Uploaded video'
  const id = createVideo(u, name.replace(/\.[a-z0-9]{2,4}$/i, ''), 'processing', 'upload')
  try { await pipeline(req, fs.createWriteStream(videoFile(id, 'source'))) } catch {
    run('DELETE FROM videos WHERE id=?', id); await media.deleteFiles(id)
    if (!res.headersSent) throw bad('The upload was interrupted. Try again.')
    return
  }
  media.enqueueFinalize(id)
  res.json({ id })
})

/* ---------- one video ---------- */
api.get('/videos/:id', (req, res) => { const v = visibleVideo(req); res.json(detail(v.id, req)) })
api.get('/videos/:id/status', (req, res) => {
  const v = visibleVideo(req), t = get('SELECT status FROM transcripts WHERE video_id=?', v.id)
  res.json({ status: v.status, progress: v.progress, version: v.version, hasSprite: !!v.has_sprite, transcript: t?.status ?? 'none' })
})
api.post('/videos/:id/unlock', json, async (req, res) => {
  const v = get('SELECT * FROM videos WHERE id=?', String(req.params.id))
  if (!v) throw new HttpError(404, 'This video does not exist, or it was deleted.', 'missing')
  const gate = gateFor(v, req)
  if (req.body.password !== undefined && gate === 'password') {
    limit(`unlock:${v.id}:${req.ip}`, 10, 300_000)
    if (!await checkPassword(String(req.body.password), v.password)) throw new HttpError(403, 'That password is not right.', 'wrong')
    run("INSERT OR REPLACE INTO grants (video_id, viewer, kind) VALUES (?,?,'password')", v.id, req.viewer)
  } else if (req.body.email !== undefined && (gate === 'email' || gate === null)) {
    run("INSERT OR REPLACE INTO grants (video_id, viewer, kind, email) VALUES (?,?,'email',?)", v.id, req.viewer, email(req.body.email))
  }
  res.json({})
})
api.patch('/videos/:id', json, async (req, res) => {
  const v = ownVideo(req), b = req.body, row: any = { updated_at: Date.now() }
  if (b.title !== undefined) row.title = str(b.title, 200) || 'Untitled recording'
  if (b.description !== undefined) row.description = str(b.description, 5000)
  if (b.privacy !== undefined) row.privacy = privacy(b.privacy)
  if (b.password !== undefined) {
    const pw = String(b.password ?? '')
    if (pw && pw.length < 4) throw bad('Use at least 4 characters for the password.')
    row.password = pw ? await hashPassword(pw) : null
    run("DELETE FROM grants WHERE video_id=? AND kind='password'", v.id)
  }
  if (b.settings) row.settings = JSON.stringify(cleanSettings(b.settings, settingsOf(v)))
  if (b.cta !== undefined) {
    row.cta = b.cta === null ? null : JSON.stringify({
      label: str(b.cta.label, 40) || 'Learn more', url: safeUrl(b.cta.url),
      color: /^#[0-9a-f]{6}$/i.test(b.cta.color) ? b.cta.color : '#0a7a5c', when: b.cta.when === 'end' ? 'end' : 'always',
    } satisfies Cta)
  }
  if (b.chapters !== undefined) row.chapters = JSON.stringify((b.chapters as any[]).slice(0, 100).map(c => ({ t: Math.max(0, Math.min(v.duration, num(c?.t))), title: str(c?.title, 120) })).filter(c => c.title).sort((a, c) => a.t - c.t))
  if (b.tags !== undefined) row.tags = JSON.stringify([...new Set((b.tags as any[]).slice(0, 20).map(t => str(t, 30).replace(/^#/, '')).filter(Boolean))])
  if (b.folderId !== undefined) { if (b.folderId) ownFolder(req, String(b.folderId)); row.folder_id = b.folderId ? String(b.folderId) : null }
  if (b.archived !== undefined) row.archived_at = b.archived ? Date.now() : null
  if (b.sharedWith !== undefined) {
    const list = [...new Set((b.sharedWith as any[]).slice(0, 100).map(email))]
    const had = new Set(all('SELECT email FROM shares WHERE video_id=?', v.id).map(r => r.email))
    tx(() => {
      run('DELETE FROM shares WHERE video_id=?', v.id)
      for (const e of list) {
        insert('shares', { video_id: v.id, email: e })
        const target = !had.has(e) && get('SELECT id FROM users WHERE email=? AND id<>?', e, v.owner_id)
        if (target) notify(v, 'shared', req.user!.name, '', null, target.id)
      }
    })
  }
  patch('videos', v.id, row)
  res.json(detail(v.id, req))
})
api.delete('/videos/:id', async (req, res) => {
  const v = ownVideo(req)
  // Archive first, delete second. Discarding an unfinished recording is the exception.
  if (!v.archived_at && v.status !== 'recording' && v.status !== 'failed') throw bad('Archive the video before deleting it for good.')
  run('DELETE FROM videos WHERE id=?', v.id)
  await inOrder(v.id, () => media.deleteFiles(v.id))
  res.json({})
})
api.post('/videos/:id/duplicate', async (req, res) => {
  const v = ownVideo(req)
  if (v.status !== 'ready') throw bad('Wait until the video has finished processing.')
  const id = newId(), now = Date.now()
  await fsp.cp(videoDir(v.id), videoDir(id), { recursive: true, filter: s => !s.endsWith('.tmp') })
  const edl = v.edl ? JSON.stringify(JSON.parse(v.edl).map((c: Clip) => c.src === v.id ? { ...c, src: id } : c)) : null
  await fsp.rename(videoFile(id, `peaks-${v.id}.json`), videoFile(id, `peaks-${id}.json`)).catch(() => {})
  insert('videos', { ...v, id, edl, title: `${v.title} (copy)`, password: null, archived_at: null, created_at: now, updated_at: now } as any)
  const t = get('SELECT * FROM transcripts WHERE video_id=?', v.id)
  if (t) insert('transcripts', { ...t, video_id: id } as any)
  res.json({ id })
})
api.post('/videos/:id/retry', (req, res) => { const v = ownVideo(req); if (v.status !== 'failed') throw bad('Nothing to retry.'); media.enqueueFinalize(v.id); res.json({}) })
api.post('/videos/:id/later', json, (req, res) => {
  const u = me(req), v = visibleVideo(req)
  if (req.body.on) run('INSERT OR IGNORE INTO watch_later (user_id, video_id, created_at) VALUES (?,?,?)', u.id, v.id, Date.now())
  else run('DELETE FROM watch_later WHERE user_id=? AND video_id=?', u.id, v.id)
  res.json({})
})
api.put('/videos/:id/thumbnail', raw, async (req, res) => {
  const v = ownVideo(req)
  if (v.status !== 'ready') throw bad('Wait until the video has finished processing.')
  if (req.query.t !== undefined) await media.makeThumb(v.id, media.publishedName(v), Math.min(Number(req.query.t) || 0, Math.max(0, v.duration - 0.1)))
  else {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw bad('Choose a picture.')
    await fsp.writeFile(videoFile(v.id, 'thumb-upload.tmp'), req.body)
    try { await media.thumbFromImage(v.id, 'thumb-upload.tmp') } catch { throw bad('That file is not a picture we can read.') } finally { await fsp.rm(videoFile(v.id, 'thumb-upload.tmp'), { force: true }) }
  }
  patch('videos', v.id, { custom_thumb: 1, has_thumb: 1, updated_at: Date.now() })
  res.json({})
})

/* ---------- comments and reactions ---------- */
function guestName(req: Request) {
  if (req.user) return req.user.name
  const n = str(req.body.name, 60)
  if (!n) throw bad('Enter your name first.', 'name')
  return n
}
api.post('/videos/:id/comments', json, (req, res) => {
  const v = visibleVideo(req)
  if (!settingsOf(v).comments) throw new HttpError(403, 'Comments are turned off for this video.')
  limit(`comment:${req.user?.id ?? req.ip}`, 30, 60_000)
  const body = str(req.body.body, 4000), name = guestName(req)
  if (!body) throw bad('Write something first.')
  const parent = req.body.parentId ? get('SELECT * FROM comments WHERE id=? AND video_id=?', String(req.body.parentId), v.id) : null
  if (req.body.parentId && !parent) throw bad('The comment you are replying to was deleted.')
  const t = parent || req.body.t == null ? null : Math.max(0, Math.min(v.duration, num(req.body.t)))
  insert('comments', { id: newId(), video_id: v.id, parent_id: parent ? parent.parent_id ?? parent.id : null, user_id: req.user?.id ?? null, viewer: req.user ? null : req.viewer, name, t, body, created_at: Date.now() })
  // A guest who signs a comment is no longer an anonymous viewer.
  if (!req.user) run('UPDATE views SET name=? WHERE video_id=? AND viewer=? AND user_id IS NULL', name, v.id, req.viewer)
  if (settingsOf(v).notify && req.user?.id !== v.owner_id) notify(v, parent ? 'reply' : 'comment', name, body, t)
  if (parent?.user_id && parent.user_id !== req.user?.id && parent.user_id !== v.owner_id) notify(v, 'reply', name, body, parent.t, parent.user_id)
  res.json(listComments(v.id, req))
})
const ownComment = (req: Request, ownerToo: boolean) => {
  const c = get('SELECT c.*, v.owner_id FROM comments c JOIN videos v ON v.id=c.video_id WHERE c.id=?', String(req.params.id))
  if (!c) throw new HttpError(404, 'That comment was already deleted.')
  if (!isMine(c, req) && !(ownerToo && c.owner_id === req.user?.id)) throw new HttpError(403, 'You can only change your own comments.')
  return c
}
api.patch('/comments/:id', json, (req, res) => {
  const c = ownComment(req, false), body = str(req.body.body, 4000)
  if (!body) throw bad('Write something first.')
  patch('comments', c.id, { body, edited_at: Date.now() })
  res.json(listComments(c.video_id, req))
})
api.delete('/comments/:id', (req, res) => { const c = ownComment(req, true); run('DELETE FROM comments WHERE id=?', c.id); res.json(listComments(c.video_id, req)) })
api.post('/videos/:id/reactions', json, (req, res) => {
  const v = visibleVideo(req)
  if (!settingsOf(v).reactions) throw new HttpError(403, 'Reactions are turned off for this video.')
  if (!EMOJIS.includes(req.body.emoji)) throw bad('Unknown reaction.')
  limit(`react:${req.user?.id ?? req.ip}`, 60, 60_000)
  const name = req.user?.name ?? (str(req.body.name, 60) || 'Someone')
  insert('reactions', { id: newId(), video_id: v.id, user_id: req.user?.id ?? null, viewer: req.user ? null : req.viewer, name, emoji: req.body.emoji, t: Math.max(0, Math.min(v.duration, num(req.body.t))), created_at: Date.now() })
  if (settingsOf(v).notify && req.user?.id !== v.owner_id) notify(v, 'reaction', name, req.body.emoji, num(req.body.t))
  res.json(listReactions(v.id, req))
})
api.delete('/reactions/:id', (req, res) => {
  const r = get('SELECT * FROM reactions WHERE id=?', String(req.params.id))
  if (r && !isMine(r, req)) throw new HttpError(403, 'You can only remove your own reactions.')
  if (r) run('DELETE FROM reactions WHERE id=?', r.id)
  res.json(r ? listReactions(r.video_id, req) : [])
})

/* ---------- views and insights ---------- */
api.post('/videos/:id/views', json, (req, res) => {
  const v = visibleVideo(req)
  limit(`view:${req.ip}`, 120, 60_000)
  const id = newId(), g = get("SELECT email FROM grants WHERE video_id=? AND viewer=? AND kind='email'", v.id, req.viewer)
  insert('views', {
    id, video_id: v.id, user_id: req.user?.id ?? null, viewer: req.viewer, name: req.user?.name ?? get('SELECT name FROM comments WHERE video_id=? AND viewer=? ORDER BY created_at DESC', v.id, req.viewer)?.name ?? null, email: req.user?.email ?? g?.email ?? null,
    buckets: '0'.repeat(VIEW_BUCKETS), is_owner: req.user?.id === v.owner_id ? 1 : 0, created_at: Date.now(), updated_at: Date.now(),
  })
  res.json({ id })
})
api.post('/views/:id', express.json({ limit: '10kb', type: () => true }), (req, res) => {
  const w = get('SELECT w.*, v.duration, v.owner_id, v.title, v.settings FROM views w JOIN videos v ON v.id=w.video_id WHERE w.id=? AND w.viewer=?', String(req.params.id), req.viewer)
  if (!w) throw new HttpError(404, 'Unknown view.')
  const b = str(req.body.buckets, VIEW_BUCKETS)
  const buckets = /^[01]{100}$/.test(b) ? [...b].map((c, i) => c === '1' || w.buckets[i] === '1' ? '1' : '0').join('') : w.buckets
  const seconds = Math.max(w.seconds, Math.min(num(req.body.seconds), 86400)), done = buckets.split('1').length - 1
  // Loom's rule: five seconds, or three quarters of a short video, or reaching the end.
  const counted = !w.is_owner && (w.counted || seconds >= 5 || done >= 75 || buckets.endsWith('1')) ? 1 : 0
  run('UPDATE views SET buckets=?, seconds=?, counted=?, cta=MAX(cta,?), updated_at=? WHERE id=?', buckets, seconds, counted, req.body.cta ? 1 : 0, Date.now(), w.id)
  if (counted && !w.counted && settingsOf(w).notify && !get('SELECT 1 FROM views WHERE video_id=? AND viewer=? AND counted=1 AND id<>?', w.video_id, req.viewer, w.id))
    notify({ id: w.video_id, owner_id: w.owner_id }, 'view', w.name ?? w.email ?? 'Someone')
  res.json({})
})
api.get('/videos/:id/insights', (req, res) => {
  const v = ownVideo(req)
  const rows = all('SELECT w.*, u.name uname, u.avatar uavatar FROM views w LEFT JOIN users u ON u.id=w.user_id WHERE w.video_id=? AND w.counted=1 ORDER BY w.created_at DESC', v.id)
  const retention = Array.from({ length: VIEW_BUCKETS }, (_, i) => rows.length ? rows.filter(r => r.buckets[i] === '1').length / rows.length : 0)
  const watched = (r: any) => (r.buckets.split('1').length - 1) / VIEW_BUCKETS
  res.json({
    views: rows.length, viewers: new Set(rows.map(r => r.user_id ?? r.email ?? r.viewer)).size, retention,
    completion: rows.length ? rows.reduce((s, r) => s + watched(r), 0) / rows.length : 0, ctaClicks: rows.filter(r => r.cta).length,
    comments: get('SELECT COUNT(*) n FROM comments WHERE video_id=?', v.id)!.n,
    reactions: all('SELECT emoji, COUNT(*) n FROM reactions WHERE video_id=? GROUP BY emoji ORDER BY n DESC', v.id),
    people: rows.slice(0, 200).map(r => ({ id: r.id, name: r.uname ?? r.name ?? r.email ?? 'Anonymous viewer', email: !r.user_id && r.name ? r.email : null, avatar: r.user_id ? avatarUrl({ id: r.user_id, avatar: r.uavatar }) : null, at: r.created_at, watched: watched(r), cta: !!r.cta })),
  })
})
api.get('/notifications', (req, res) => {
  const u = me(req)
  res.json({
    unread: get('SELECT COUNT(*) n FROM notifications WHERE user_id=? AND read_at IS NULL', u.id)!.n,
    items: all('SELECT n.id, n.type, n.actor, n.body, n.t, n.created_at createdAt, n.read_at readAt, n.video_id videoId, v.title, v.has_thumb hasThumb, v.version FROM notifications n JOIN videos v ON v.id=n.video_id WHERE n.user_id=? ORDER BY n.created_at DESC LIMIT 100', u.id),
  })
})
api.post('/notifications/read', (req, res) => { run('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL', Date.now(), me(req).id); res.json({}) })

/* ---------- editor ---------- */
api.get('/videos/:id/edit', (req, res) => {
  const v = ownVideo(req)
  if (v.status !== 'ready') throw bad('Wait until the video has finished processing.')
  const clips = clipsOf(v), ids = new Set([v.id, ...clips.map(c => c.src)])
  res.json({ clips, edited: !!v.edl, title: v.title, width: v.width, height: v.height, sources: Object.fromEntries([...ids].map(s => [s, partInfo(v.id, s)])) })
})
api.post('/videos/:id/parts', json, async (req, res) => {
  const v = ownVideo(req), s = visibleVideo(req, String(req.body.src ?? ''))
  if (s.owner_id !== req.user!.id && !settingsOf(s).downloads) throw new HttpError(403, 'The owner of that video does not allow copies of it.')
  if (s.status !== 'ready') throw bad('That video has not finished processing.')
  await media.attachPart(v.id, s.id)
  const info = partInfo(v.id, s.id)
  if (s.id !== v.id) await fsp.writeFile(videoFile(v.id, `part-${s.id}.json`), JSON.stringify(info))
  // Bring in the finished cut of that video, not the parts its owner removed.
  const clips = clipsOf(s).filter(c => c.src === s.id)
  res.json({ src: s.id, ...info, clips: clips.length ? clips : [{ src: s.id, start: 0, end: s.original_duration }] })
})
api.get('/videos/:id/waveform/:src', async (req, res) => { const v = ownVideo(req); res.json(await media.waveform(v.id, partOf(v, String(req.params.src)))) })
api.get('/videos/:id/silences/:src', async (req, res) => {
  const v = ownVideo(req)
  res.json(await media.silences(v.id, partOf(v, String(req.params.src)), Math.min(5, Math.max(0.4, Number(req.query.gap) || 0.8))))
})
export function partOf(v: any, src: string) {
  if (!/^[0-9a-f]{32}$/.test(src) || !fs.existsSync(media.partPath(v.id, src))) throw new HttpError(404, 'That clip is not part of this video.')
  return src
}
api.put('/videos/:id/edit', json, (req, res) => {
  const v = ownVideo(req)
  if (v.status !== 'ready') throw bad('Wait until the video has finished processing.')
  const list = Array.isArray(req.body.clips) ? req.body.clips : []
  if (list.length > 200) throw bad('That is too many cuts. The most is 200 clips.')
  const clips: Clip[] = list.map((c: any) => {
    const src = partOf(v, String(c?.src)), max = partInfo(v.id, src).duration
    return { src, start: Math.max(0, num(c.start)), end: Math.min(max, num(c.end)) }
  }).filter((c: Clip) => c.end - c.start >= MIN_CLIP)
  if (!clips.length || totalLength(clips) < 0.2) throw bad('There is nothing left to save. Undo a cut first.')
  media.enqueueEdit(v.id, clips)
  res.json({})
})
api.delete('/videos/:id/edit', (req, res) => { const v = ownVideo(req); if (v.status !== 'ready') throw bad('Wait until the video has finished processing.'); if (v.edl) media.enqueueEdit(v.id, null); res.json({}) })

/* ---------- transcript ---------- */
api.post('/videos/:id/transcribe', (req, res) => {
  const v = ownVideo(req)
  if (media.whisper.state !== 'ready') throw bad('Turn on transcripts in Settings first.')
  if (!v.has_audio) throw bad('This video has no sound.')
  media.enqueueTranscript(v.id); res.json({})
})
api.patch('/videos/:id/transcript', json, (req, res) => {
  const v = ownVideo(req), lines = outputSegments(v), i = num(req.body.index, -1), text = str(req.body.text, 1000)
  if (!lines[i] || !text) throw bad('That line could not be changed.')
  // Find the original line behind the one shown, since cuts shift the times.
  let at = 0
  for (const c of clipsOf(v)) {
    const len = c.end - c.start, mid = (lines[i].start + lines[i].end) / 2
    if (mid <= at + len) {
      if (c.src !== v.id) throw bad('Correct this line in the video it came from.')
      const segs = sourceSegments(v.id), t = c.start + mid - at
      const s = segs.find(s => t >= s.start && t <= s.end)
      if (s) { s.text = text; run('UPDATE transcripts SET segments=? WHERE video_id=?', JSON.stringify(segs), v.id) }
      break
    }
    at += len
  }
  res.json(outputSegments(v))
})
const captions = (req: Request) => {
  const v = visibleVideo(req)
  if (!settingsOf(v).transcript && v.owner_id !== req.user?.id) throw new HttpError(403, 'The transcript is turned off for this video.')
  return { v, lines: outputSegments(v) }
}
api.get('/videos/:id/captions.vtt', (req, res) => { res.type('text/vtt').send(toVtt(captions(req).lines)) })
api.get('/videos/:id/captions.srt', (req, res) => { const { v, lines } = captions(req); attachment(res, v.title, 'srt'); res.type('text/plain').send(toSrt(lines)) })

export function attachment(res: Response, title: string, ext: string) {
  const plain = title.replace(/[^\w .()-]+/g, '_').slice(0, 100) || 'video'
  res.setHeader('Content-Disposition', `attachment; filename="${plain}.${ext}"; filename*=UTF-8''${encodeURIComponent(title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 120))}.${ext}`)
}
