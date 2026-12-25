import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { client, sampleWebm, startServer, until } from './server.ts'

let s: Awaited<ReturnType<typeof startServer>>
let owner: ReturnType<typeof client>, guest: ReturnType<typeof client>, mate: ReturnType<typeof client>
let webm: Buffer
const pw = crypto.randomBytes(9).toString('hex')
before(async () => {
  s = await startServer(4811, { ABANDON_MS: '1500' })
  owner = client(s.url); guest = client(s.url); mate = client(s.url)
  const f = path.join(s.dir, 'sample.webm'); sampleWebm(f); webm = fs.readFileSync(f)
})
after(() => s.stop())

const ready = (c: typeof owner, id: string) => until(async () => {
  const r = (await c('GET', `/api/videos/${id}/status`)).body
  if (r.status === 'failed') throw new Error((await c('GET', `/api/videos/${id}`)).body.error)
  return r.status === 'ready' && r.hasSprite && r
}, 30_000, 'processing')
async function record(cuts: any[] = [], title = 'Demo') {
  const { id } = (await owner('POST', '/api/videos', { title, mime: 'video/webm' })).body
  const size = Math.ceil(webm.length / 4)
  for (let i = 0; i < 4; i++) assert.equal((await owner('PUT', `/api/videos/${id}/chunks/${i}`, new Uint8Array(webm.subarray(i * size, (i + 1) * size)))).status, 200)
  assert.equal((await owner('POST', `/api/videos/${id}/finish`, { duration: 8, cuts })).status, 200)
  return id as string
}

test('accounts: first one is admin, others need an invite', async () => {
  assert.equal((await owner('GET', '/api/bootstrap')).body.needsSetup, true)
  assert.equal((await owner('GET', '/api/videos')).status, 401)
  assert.equal((await owner('POST', '/api/auth/signup', { name: 'Test Owner', email: 'owner@example.com', password: 'short' })).status, 400)
  const r = await owner('POST', '/api/auth/signup', { name: 'Test Owner', email: 'Owner@Example.com', password: pw })
  assert.equal(r.body.user.role, 'admin')
  assert.equal((await mate('POST', '/api/auth/signup', { name: 'Mate', email: 'mate@example.com', password: pw })).status, 403)
  const { invite } = (await owner('POST', '/api/team/invite')).body
  assert.equal((await mate('POST', '/api/auth/signup', { name: 'Mate', email: 'mate@example.com', password: pw, invite })).body.user.role, 'member')
  assert.equal((await mate('POST', '/api/team/invite')).status, 403)
  assert.equal((await guest('POST', '/api/auth/login', { email: 'owner@example.com', password: 'wrong' })).status, 401)
  assert.equal((await owner('PATCH', '/api/me', { name: 'x' }, { origin: 'https://evil.example' })).status, 403)
})

let id = ''
test('a recording becomes a playable MP4 with pictures', async () => {
  id = await record()
  await ready(owner, id)
  const v = (await owner('GET', `/api/videos/${id}`)).body
  assert.ok(Math.abs(v.duration - 8) < 0.15, `duration ${v.duration}`)
  assert.equal(v.width, 640); assert.equal(v.hasAudio, true)
  const range = await guest('GET', `/media/${id}/video.mp4`, undefined, { range: 'bytes=0-99' })
  assert.equal(range.status, 206); assert.equal(range.body.length, 100)
  for (const f of ['thumb.jpg', 'preview.webp', 'sprite.jpg']) assert.equal((await guest('GET', `/media/${id}/${f}`)).status, 200, f)
  assert.ok(!fs.existsSync(path.join(s.dir, 'videos', id, 'source')))
})
test('repeated and missing pieces are handled', async () => {
  const { id: r } = (await owner('POST', '/api/videos', { title: 'x' })).body
  assert.equal((await owner('PUT', `/api/videos/${r}/chunks/0`, new Uint8Array([1, 2]))).status, 200)
  assert.equal((await owner('PUT', `/api/videos/${r}/chunks/0`, new Uint8Array([1, 2]))).status, 200)
  assert.equal(fs.statSync(path.join(s.dir, 'videos', r, 'source')).size, 2)
  assert.equal((await owner('PUT', `/api/videos/${r}/chunks/5`, new Uint8Array([1]))).status, 409)
  assert.equal((await owner('DELETE', `/api/videos/${r}`)).status, 200)
  assert.ok(!fs.existsSync(path.join(s.dir, 'videos', r)))
})
test('rewound parts are cut, and can be brought back', async () => {
  const r = await record([{ start: 2, end: 5 }], 'Rewound')
  await ready(owner, r)
  let v = (await owner('GET', `/api/videos/${r}`)).body
  assert.ok(Math.abs(v.duration - 5) < 0.15, `duration ${v.duration}`); assert.equal(v.edited, true)
  await owner('DELETE', `/api/videos/${r}/edit`); await ready(owner, r)
  v = (await owner('GET', `/api/videos/${r}`)).body
  assert.ok(Math.abs(v.duration - 8) < 0.15); assert.equal(v.edited, false)
})
test('comments, replies, reactions and who may change them', async () => {
  assert.equal((await guest('POST', `/api/videos/${id}/comments`, { body: 'hi', t: 6 })).body.code, 'name')
  const list = (await guest('POST', `/api/videos/${id}/comments`, { body: 'Nice', t: 6, name: 'Gina' })).body
  assert.equal(list[0].author, 'Gina'); assert.equal(list[0].mine, true)
  await owner('POST', `/api/videos/${id}/comments`, { body: 'Thanks', parentId: list[0].id })
  assert.equal((await mate('PATCH', `/api/comments/${list[0].id}`, { body: 'hacked' })).status, 403)
  assert.equal((await guest('POST', `/api/videos/${id}/reactions`, { emoji: '😍', t: 6 })).body.length, 1)
  assert.equal((await guest('POST', `/api/videos/${id}/reactions`, { emoji: 'x', t: 1 })).status, 400)
  const n = (await owner('GET', '/api/notifications')).body
  assert.deepEqual(n.items.map((i: any) => i.type).sort(), ['comment', 'reaction'])
})
test('editing moves comments, stitches videos and keeps the original', async () => {
  const other = await record([], 'Other'); await ready(owner, other)
  const part = (await owner('POST', `/api/videos/${id}/parts`, { src: other })).body
  assert.equal((await mate('PUT', `/api/videos/${id}/edit`, { clips: [] })).status, 403)
  assert.equal((await owner('PUT', `/api/videos/${id}/edit`, { clips: [] })).status, 400)
  assert.equal((await owner('PUT', `/api/videos/${id}/edit`, { clips: [{ src: id, start: 0, end: 2 }, { src: part.src, start: 0, end: 3 }, { src: id, start: 5, end: 8 }] })).status, 200)
  await ready(owner, id)
  const v = (await owner('GET', `/api/videos/${id}`)).body
  assert.ok(Math.abs(v.duration - 8) < 0.2, `duration ${v.duration}`)
  assert.equal(v.commentList[0].t, 6)
  await owner('PUT', `/api/videos/${id}/edit`, { clips: [{ src: id, start: 5, end: 8 }] }); await ready(owner, id)
  assert.equal((await owner('GET', `/api/videos/${id}`)).body.commentList[0].t, 1)
  const w = (await owner('GET', `/api/videos/${id}/waveform/${id}`)).body
  assert.ok(w.peaks.length > 350 && w.peaks[4 * w.rate] < 5 && w.peaks[1 * w.rate] > 50)
  const gaps = (await owner('GET', `/api/videos/${id}/silences/${id}`)).body
  assert.equal(gaps.length, 1); assert.ok(Math.abs(gaps[0].start - 3.15) < 0.1 && Math.abs(gaps[0].end - 4.85) < 0.1, JSON.stringify(gaps))
})
test('privacy levels, password and email gate', async () => {
  const see = async (c: typeof owner) => { const r = await c('GET', `/api/videos/${id}`); return r.status === 200 ? 'ok' : r.body.code }
  assert.deepEqual([await see(guest), await see(mate)], ['ok', 'ok'])
  await owner('PATCH', `/api/videos/${id}`, { privacy: 'workspace' }); assert.deepEqual([await see(guest), await see(mate)], ['login', 'ok'])
  await owner('PATCH', `/api/videos/${id}`, { privacy: 'restricted' }); assert.deepEqual([await see(guest), await see(mate)], ['login', 'private'])
  assert.equal((await guest('GET', `/media/${id}/video.mp4`)).status, 401); assert.equal((await mate('GET', `/media/${id}/thumb.jpg`)).status, 403)
  assert.ok(!(await guest('GET', `/share/${id}`)).body.includes('Demo'))
  await owner('PATCH', `/api/videos/${id}`, { sharedWith: ['mate@example.com'] }); assert.equal(await see(mate), 'ok')
  assert.equal((await mate('GET', '/api/videos?view=shared')).body.length, 1)
  await owner('PATCH', `/api/videos/${id}`, { privacy: 'public', password: 'open sesame' }); assert.equal(await see(guest), 'password')
  assert.equal((await guest('POST', `/api/videos/${id}/unlock`, { password: 'nope' })).status, 403)
  await guest('POST', `/api/videos/${id}/unlock`, { password: 'open sesame' }); assert.equal(await see(guest), 'ok')
  await owner('PATCH', `/api/videos/${id}`, { password: null, settings: { emailGate: 'require', downloads: false } }); assert.equal(await see(guest), 'email')
  await guest('POST', `/api/videos/${id}/unlock`, { email: 'gina@example.com' }); assert.equal(await see(guest), 'ok')
  assert.equal((await guest('GET', `/media/${id}/download`)).status, 403); assert.equal((await owner('GET', `/media/${id}/download`)).status, 200)
  assert.equal((await owner('PATCH', `/api/videos/${id}`, { cta: { label: 'Go', url: 'javascript:alert(1)' } })).status, 400)
  assert.equal((await owner('PATCH', `/api/videos/${id}`, { cta: { label: 'Go', url: 'example.com/x' } })).body.cta.url, 'https://example.com/x')
})
test('views count after five seconds, and the owner is left out', async () => {
  const v1 = (await guest('POST', `/api/videos/${id}/views`, {})).body.id, half = '1'.repeat(50) + '0'.repeat(50)
  await guest('POST', `/api/views/${v1}`, { buckets: half, seconds: 1 })
  assert.equal((await owner('GET', `/api/videos/${id}/insights`)).body.views, 0)
  await guest('POST', `/api/views/${v1}`, { buckets: half, seconds: 6, cta: true })
  const v2 = (await owner('POST', `/api/videos/${id}/views`, {})).body.id; await owner('POST', `/api/views/${v2}`, { buckets: '1'.repeat(100), seconds: 60 })
  assert.equal((await mate('POST', `/api/views/${v1}`, { seconds: 9 })).status, 404)
  const i = (await owner('GET', `/api/videos/${id}/insights`)).body
  assert.deepEqual([i.views, i.viewers, i.completion, i.ctaClicks, i.people[0].name, i.people[0].email], [1, 1, 0.5, 1, 'Gina', 'gina@example.com'])
})
test('library: search, folders, duplicate, archive before delete', async () => {
  const f = (await owner('POST', '/api/folders', { name: 'Demos' })).body
  await owner('PATCH', `/api/videos/${id}`, { folderId: f.id, title: '100% done', tags: ['#bug', 'bug', 'ui'] })
  const titles = async (q: string) => (await owner('GET', `/api/videos?${q}`)).body.map((v: any) => v.title)
  assert.deepEqual(await titles(`folder=${f.id}`), ['100% done']); assert.ok(!(await titles('')).includes('100% done'))
  assert.deepEqual(await titles('q=100%25'), ['100% done']); assert.deepEqual(await titles('q=bug'), ['100% done'])
  const d = (await owner('POST', `/api/videos/${id}/duplicate`)).body.id
  assert.equal((await owner('GET', `/media/${d}/video.mp4`)).status, 200)
  assert.equal((await owner('PUT', `/api/videos/${d}/edit`, { clips: [{ src: d, start: 0, end: 1 }] })).status, 200); await ready(owner, d)
  assert.equal((await owner('DELETE', `/api/videos/${d}`)).status, 400)
  await owner('PATCH', `/api/videos/${d}`, { archived: true }); assert.equal((await owner('DELETE', `/api/videos/${d}`)).status, 200)
  assert.equal((await owner('GET', `/api/videos/${d}`)).status, 404)
})
test('uploads work, and a non-video fails with a clear message', async () => {
  const up = (await owner('POST', '/api/upload?name=clip.webm', new Uint8Array(webm))).body.id
  await ready(owner, up); assert.equal((await owner('GET', `/api/videos/${up}`)).body.title, 'clip')
  const bad = (await owner('POST', '/api/upload?name=notes.txt', new TextEncoder().encode('hello'))).body.id
  await until(async () => (await owner('GET', `/api/videos/${bad}/status`)).body.status === 'failed')
  assert.equal((await owner('DELETE', `/api/videos/${bad}`)).status, 200)
})
test('a recording whose tab closed is saved', async () => {
  const { id: r } = (await owner('POST', '/api/videos', { title: 'Closed tab' })).body
  await owner('PUT', `/api/videos/${r}/chunks/0`, new Uint8Array(webm.subarray(0, Math.floor(webm.length * 0.7))))
  await owner('POST', `/api/videos/${r}/abandon`); await ready(owner, r)
  const d = (await owner('GET', `/api/videos/${r}`)).body.duration
  assert.ok(d > 3 && d < 8, `duration ${d}`)
})
