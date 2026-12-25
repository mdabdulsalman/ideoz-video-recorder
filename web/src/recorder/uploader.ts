import { api, ApiError } from '../api'
import { sleep } from './clock'

/** Sends a recording to the server piece by piece while it is still being made. Pieces go in order and are retried until they arrive. */
export class Uploader {
  id: string | null = null
  sent = 0
  queued = 0
  stalled = false
  private pieces: Blob[] = []
  private next = 0
  private working = false
  private closed = false
  private idle: (() => void)[] = []
  fatal: Error | null = null
  private title: string
  private mime: string
  private onChange: () => void

  constructor(title: string, mime: string, onChange: () => void) { this.title = title; this.mime = mime; this.onChange = onChange; this.pump() }

  add(b: Blob) { if (!b.size) return; this.pieces.push(b); this.queued += b.size; this.pump() }

  private async pump() {
    if (this.working || this.closed) return
    this.working = true
    let tries = 0
    while (!this.closed && !this.fatal && (!this.id || this.next < this.pieces.length)) {
      try {
        if (!this.id) {
          const { id } = await api<{ id: string }>('POST', '/api/videos', { title: this.title, mime: this.mime })
          this.id = id
          if (this.closed) { this.remove(); break }
        } else {
          const b = this.pieces[this.next]
          await api('PUT', `/api/videos/${this.id}/chunks/${this.next}`, b, { signal: AbortSignal.timeout(60_000) })
          this.next++; this.sent += b.size; this.queued -= b.size
        }
        tries = 0
        this.stalled = false
        this.onChange()
      } catch (e) {
        // Offline or a server hiccup is worth waiting out. A refusal is not.
        if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 429) { this.fatal = e; break }
        this.stalled = ++tries > 1
        this.onChange()
        await sleep(Math.min(8000, 500 * 2 ** tries))
      }
    }
    this.working = false
    if (this.fatal || (this.id && this.next >= this.pieces.length)) this.idle.splice(0).forEach(f => f())
  }
  /** Resolves once everything handed over so far is on the server. */
  async drain() {
    if (!this.fatal && (this.working || !this.id || this.next < this.pieces.length)) { const p = new Promise<void>(r => this.idle.push(r)); this.pump(); await p }
    if (this.fatal) throw this.fatal
  }
  retry() { this.fatal = null; this.pump() }
  blob(type: string) { return new Blob(this.pieces, { type }) }
  /** Keep trying: a take you threw away must not turn up in the library because the connection was down at that moment. */
  private async remove() {
    for (let i = 0; this.id && i < 8; i++) {
      try { await api('DELETE', `/api/videos/${this.id}`, undefined, { keepalive: true }); return } catch (e) { if ((e as ApiError).status >= 400 && (e as ApiError).status < 500) return; await sleep(500 * 2 ** i) }
    }
  }
  discard() { this.closed = true; this.remove() }
}
