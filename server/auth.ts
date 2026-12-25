import crypto from 'node:crypto'
import { promisify } from 'node:util'
import type { NextFunction, Request, Response } from 'express'
import { PUBLIC_URL } from './config.ts'
import { get, insert, newId, run } from './db.ts'
import { DEFAULT_SETTINGS } from '../shared/types.ts'
import type { User } from '../shared/types.ts'

const scrypt = promisify(crypto.scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>
const MONTH = 30 * 86400_000

export class HttpError extends Error {
  status: number; code?: string
  constructor(status: number, message: string, code?: string) { super(message); this.status = status; this.code = code }
}

export async function hashPassword(pw: string) {
  const salt = crypto.randomBytes(16)
  return `${salt.toString('hex')}:${(await scrypt(pw.normalize('NFKC'), salt, 32)).toString('hex')}`
}
export async function checkPassword(pw: string, stored: string) {
  const [salt, hash] = stored.split(':')
  return crypto.timingSafeEqual(await scrypt(String(pw).normalize('NFKC'), Buffer.from(salt, 'hex'), 32), Buffer.from(hash, 'hex'))
}

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
export const cookies = (req: Request) => Object.fromEntries((req.headers.cookie ?? '').split(/;\s*/).filter(Boolean).map(c => {
  const i = c.indexOf('='); return [c.slice(0, i), decodeURIComponent(c.slice(i + 1))]
}))
const cookieOptions = { httpOnly: true, sameSite: 'lax' as const, path: '/', secure: PUBLIC_URL?.startsWith('https:') ?? false }

export function startSession(res: Response, userId: string) {
  const token = newId(32)
  insert('sessions', { token: sha(token), user_id: userId, expires_at: Date.now() + MONTH })
  res.cookie('ideoz_sid', token, { ...cookieOptions, maxAge: MONTH })
}
export function endSession(req: Request, res: Response) {
  const t = cookies(req).ideoz_sid
  if (t) run('DELETE FROM sessions WHERE token=?', sha(t))
  res.clearCookie('ideoz_sid', cookieOptions)
}

export const avatarUrl = (u: { id: string; avatar: string | null }) => u.avatar ? `/media/avatar/${u.id}?v=${u.avatar}` : null
export function toUser(r: any): User {
  return {
    id: r.id, email: r.email, name: r.name, role: r.role, avatar: avatarUrl(r),
    defaults: { ...DEFAULT_SETTINGS, ...JSON.parse(r.defaults) }, defaultPrivacy: r.default_privacy,
  }
}

declare global { namespace Express { interface Request { user: User | null; viewer: string } } }

export function identify(req: Request, res: Response, next: NextFunction) {
  const c = cookies(req)
  req.user = null
  if (c.ideoz_sid) {
    const row = get('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at>?', sha(c.ideoz_sid), Date.now())
    if (row) req.user = toUser(row)
  }
  req.viewer = /^[0-9a-f]{32}$/.test(c.ideoz_viewer ?? '') ? c.ideoz_viewer : ''
  if (!req.viewer) {
    req.viewer = newId()
    res.cookie('ideoz_viewer', req.viewer, { ...cookieOptions, maxAge: 365 * 86400_000 })
  }
  next()
}

/** Browsers send Origin on every write; refuse writes that came from another site. */
export function sameOrigin(req: Request, _res: Response, next: NextFunction) {
  if (req.method === 'GET' || req.method === 'HEAD') return next()
  const origin = req.headers.origin
  if (origin && origin !== 'null') {
    let host = ''
    try { host = new URL(origin).host } catch {}
    if (host !== req.headers.host && origin !== PUBLIC_URL && !(process.env.DEV_ORIGIN && origin === process.env.DEV_ORIGIN)) throw new HttpError(403, 'This request came from another site.')
  } else if (origin === 'null') throw new HttpError(403, 'This request came from another site.')
  next()
}

export function me(req: Request): User {
  if (!req.user) throw new HttpError(401, 'Please sign in.', 'login')
  return req.user
}

const hits = new Map<string, number[]>()
/** At most `max` tries per `ms` for each key. */
export function limit(key: string, max: number, ms: number) {
  const now = Date.now(), list = (hits.get(key) ?? []).filter(t => t > now - ms)
  if (list.length >= max) throw new HttpError(429, 'Too many tries. Wait a moment and try again.')
  list.push(now); hits.set(key, list)
  if (hits.size > 5000) for (const [k, v] of hits) if (v.at(-1)! < now - 3600_000) hits.delete(k)
}
