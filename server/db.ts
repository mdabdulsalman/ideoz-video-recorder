import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import path from 'node:path'
import crypto from 'node:crypto'
import { DATA } from './config.ts'

export const db = new DatabaseSync(path.join(DATA, 'ideoz.db'))
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password TEXT NOT NULL, avatar TEXT,
  role TEXT NOT NULL DEFAULT 'member', defaults TEXT NOT NULL DEFAULT '{}', default_privacy TEXT NOT NULL DEFAULT 'public',
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS videos (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
  title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, error TEXT, progress REAL NOT NULL DEFAULT 0,
  mime TEXT, chunks INTEGER NOT NULL DEFAULT 0, last_chunk_at INTEGER,
  original_duration REAL NOT NULL DEFAULT 0, duration REAL NOT NULL DEFAULT 0,
  width INTEGER NOT NULL DEFAULT 0, height INTEGER NOT NULL DEFAULT 0, size INTEGER NOT NULL DEFAULT 0, has_audio INTEGER NOT NULL DEFAULT 0,
  has_thumb INTEGER NOT NULL DEFAULT 0, custom_thumb INTEGER NOT NULL DEFAULT 0, has_preview INTEGER NOT NULL DEFAULT 0, has_sprite INTEGER NOT NULL DEFAULT 0,
  privacy TEXT NOT NULL DEFAULT 'public', password TEXT, settings TEXT NOT NULL DEFAULT '{}', cta TEXT, chapters TEXT NOT NULL DEFAULT '[]',
  tags TEXT NOT NULL DEFAULT '[]', edl TEXT, version INTEGER NOT NULL DEFAULT 1,
  archived_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS videos_owner ON videos(owner_id, archived_at, created_at);
CREATE TABLE IF NOT EXISTS shares (video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE, email TEXT NOT NULL, PRIMARY KEY (video_id, email));
CREATE TABLE IF NOT EXISTS grants (
  video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE, viewer TEXT NOT NULL, kind TEXT NOT NULL, email TEXT,
  PRIMARY KEY (video_id, viewer, kind));
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY, video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE, parent_id TEXT REFERENCES comments(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL, viewer TEXT, name TEXT NOT NULL, t REAL, body TEXT NOT NULL,
  created_at INTEGER NOT NULL, edited_at INTEGER);
CREATE INDEX IF NOT EXISTS comments_video ON comments(video_id, created_at);
CREATE TABLE IF NOT EXISTS reactions (
  id TEXT PRIMARY KEY, video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE, user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  viewer TEXT, name TEXT NOT NULL, emoji TEXT NOT NULL, t REAL NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS reactions_video ON reactions(video_id, created_at);
CREATE TABLE IF NOT EXISTS views (
  id TEXT PRIMARY KEY, video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE, user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  viewer TEXT NOT NULL, name TEXT, email TEXT, buckets TEXT NOT NULL, seconds REAL NOT NULL DEFAULT 0, counted INTEGER NOT NULL DEFAULT 0,
  cta INTEGER NOT NULL DEFAULT 0, is_owner INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS views_video ON views(video_id, counted);
CREATE TABLE IF NOT EXISTS watch_later (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL, PRIMARY KEY (user_id, video_id));
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  type TEXT NOT NULL, actor TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', t REAL, created_at INTEGER NOT NULL, read_at INTEGER);
CREATE INDEX IF NOT EXISTS notifications_user ON notifications(user_id, created_at);
CREATE TABLE IF NOT EXISTS transcripts (
  video_id TEXT PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE, status TEXT NOT NULL, segments TEXT NOT NULL DEFAULT '[]', error TEXT);
`)

type Row = Record<string, any>
const cache = new Map<string, ReturnType<typeof db.prepare>>()
const prep = (sql: string) => {
  let s = cache.get(sql)
  if (!s) cache.set(sql, (s = db.prepare(sql)))
  return s
}
export const all = (sql: string, ...p: SQLInputValue[]) => prep(sql).all(...p) as Row[]
export const get = (sql: string, ...p: SQLInputValue[]) => prep(sql).get(...p) as Row | undefined
export const run = (sql: string, ...p: SQLInputValue[]) => prep(sql).run(...p)

export function insert(table: string, row: Record<string, SQLInputValue>) {
  const k = Object.keys(row)
  run(`INSERT INTO ${table} (${k.join(',')}) VALUES (${k.map(() => '?').join(',')})`, ...Object.values(row))
}
/** Column names come from our own code, never from a request. */
export function patch(table: string, id: string, row: Record<string, SQLInputValue>) {
  const k = Object.keys(row)
  if (k.length) run(`UPDATE ${table} SET ${k.map(c => `${c}=?`).join(',')} WHERE id=?`, ...Object.values(row), id)
}
export function tx<T>(fn: () => T): T {
  db.exec('BEGIN')
  try { const r = fn(); db.exec('COMMIT'); return r } catch (e) { db.exec('ROLLBACK'); throw e }
}
export const newId = (bytes = 16) => crypto.randomBytes(bytes).toString('hex')
export const kvGet = (key: string) => get('SELECT value FROM kv WHERE key=?', key)?.value as string | undefined
export const kvSet = (key: string, value: string) =>
  run('INSERT INTO kv (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, value)
