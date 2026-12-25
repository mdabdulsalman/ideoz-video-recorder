import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export const ROOT = path.resolve(import.meta.dirname, '..')
/** A throwaway server with its own empty data folder. Never touches ./data. */
export async function startServer(port: number, env: Record<string, string> = {}) {
  const dir = path.join(ROOT, `.test-data-${port}`)
  fs.rmSync(dir, { recursive: true, force: true })
  const p = spawn(process.execPath, ['server/index.ts'], { cwd: ROOT, env: { ...process.env, PORT: String(port), DATA_DIR: dir, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  p.stdout.on('data', d => { log += d }); p.stderr.on('data', d => { log += d })
  for (let i = 0; !log.includes('running at'); i++) {
    if (i > 100 || p.exitCode !== null) throw new Error('server did not start: ' + log)
    await new Promise(r => setTimeout(r, 100))
  }
  return { url: `http://localhost:${port}`, dir, log: () => log, stop: async () => { p.kill(); await new Promise(r => p.exitCode === null ? p.once('exit', r) : r(0)); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) } }
}
/** A webm like the browser makes: H.264 + Opus, with a silent gap from 3 s to 5 s. */
export function sampleWebm(file: string, seconds = 8, color = 'testsrc2') {
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `${color}=s=640x360:r=30:d=${seconds}`, '-f', 'lavfi', '-i', `sine=440:d=${seconds}`,
    '-af', "volume='if(between(t,3,5),0,1)':eval=frame", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '60', '-c:a', 'libopus', '-f', 'matroska', file])
}
/** A tiny browser: keeps cookies between requests. */
export function client(base: string) {
  const jar = new Map<string, string>()
  return async (method: string, url: string, body?: unknown, extra: Record<string, string> = {}) => {
    const bin = body instanceof Uint8Array
    const res = await fetch(base + url, {
      method, redirect: 'manual', body: body === undefined ? undefined : bin ? body as any : JSON.stringify(body),
      headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...(body === undefined ? {} : { 'content-type': bin ? 'application/octet-stream' : 'application/json' }), ...extra },
    })
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); jar.set(k, v) }
    const type = res.headers.get('content-type') ?? ''
    return { status: res.status, headers: res.headers, body: type.includes('json') ? await res.json() : type.startsWith('text') ? await res.text() : new Uint8Array(await res.arrayBuffer()) } as { status: number; headers: Headers; body: any }
  }
}
export async function until<T>(fn: () => Promise<T | false | undefined | null>, ms = 30_000, what = 'condition'): Promise<T> {
  const end = Date.now() + ms
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out waiting for ${what}`); await new Promise(r => setTimeout(r, 100)) }
}
