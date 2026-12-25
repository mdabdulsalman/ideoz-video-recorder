import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { User } from '../../shared/types'
import { api, message } from './api'

export interface Boot { user: User | null; workspace: string; needsSetup: boolean; ffmpeg: boolean; whisper: boolean; speech: string }
export const AppContext = createContext<{ boot: Boot; refresh: () => Promise<void> }>(null as any)
export const useApp = () => useContext(AppContext)

/** Load something from the server and keep it. `reload` fetches again without blanking the screen. */
export function useData<T>(url: string | null) {
  const [state, set] = useState<{ url: string | null; data: T | null; error: any }>({ url: null, data: null, error: null })
  const current = useRef(url)
  current.current = url
  const reload = useCallback(async () => {
    if (!url) return
    try { const data = await api<T>('GET', url); if (current.current === url) set({ url, data, error: null }) }
    catch (error) { if (current.current === url) set(s => ({ url, data: s.url === url ? s.data : null, error })) }
  }, [url])
  useEffect(() => { reload() }, [reload])
  const setData = useCallback((f: T | ((d: T) => T)) => set(s => ({ ...s, data: typeof f === 'function' ? (f as any)(s.data) : f })), [])
  const fresh = state.url === url
  return { data: fresh ? state.data : null, error: fresh ? state.error : null, loading: !fresh, reload, setData }
}

export interface Toast { id: number; text: string; bad?: boolean; action?: { label: string; run: () => void } }
let toasts: Toast[] = [], n = 0
const listeners = new Set<(t: Toast[]) => void>()
const emit = () => listeners.forEach(f => f(toasts))
export function toast(text: string, o: { bad?: boolean; action?: Toast['action'] } = {}) {
  const t = { id: ++n, text, ...o }
  toasts = [...toasts.filter(x => x.text !== text).slice(-2), t]; emit()
  setTimeout(() => dropToast(t.id), o.action || o.bad ? 7000 : 3500)
}
export const dropToast = (id: number) => { toasts = toasts.filter(t => t.id !== id); emit() }
export function useToasts() { const [t, set] = useState(toasts); useEffect(() => { listeners.add(set); return () => { listeners.delete(set) } }, []); return t }
export const oops = (e: unknown) => toast(message(e), { bad: true })

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch {}
  // Plain http pages have no clipboard API.
  const a = Object.assign(document.createElement('textarea'), { value: text }); a.style.cssText = 'position:fixed;opacity:0'
  document.body.append(a); a.select()
  try { return document.execCommand('copy') } catch { return false } finally { a.remove() }
}
export const shareUrl = (id: string) => `${location.origin}/share/${id}`
export async function copyLink(id: string, at = 0) {
  toast(await copyText(shareUrl(id) + (at ? `?t=${Math.floor(at)}` : '')) ? 'Link copied' : 'Your browser blocked copying. Select the link and copy it by hand.')
}

export function ago(t: number) {
  const s = (Date.now() - t) / 1000, f = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  if (s < 45) return 'just now'
  if (s < 2700) return f.format(-Math.round(s / 60), 'minute')
  if (s < 79200) return f.format(-Math.round(s / 3600), 'hour')
  if (s < 2160000) return f.format(-Math.round(s / 86400), 'day')
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}
export const plural = (n: number, one: string, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`

export type Theme = 'system' | 'light' | 'dark'
export const getTheme = () => (localStorage.getItem('ideoz.theme') as Theme) ?? 'system'
export function setTheme(t: Theme) {
  localStorage.setItem('ideoz.theme', t)
  document.documentElement.classList.toggle('dark', t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches))
}
export function useTitle(t: string) { useEffect(() => { document.title = t ? `${t} · Ideoz` : 'Ideoz' }, [t]) }

export function uploadFile(file: File, onProgress: (p: number) => void): { done: Promise<{ id: string }>; cancel: () => void } {
  const x = new XMLHttpRequest()
  const done = new Promise<{ id: string }>((ok, no) => {
    x.open('POST', `/api/upload?name=${encodeURIComponent(file.name)}`)
    x.upload.onprogress = e => onProgress(e.loaded / e.total)
    x.onload = () => { try { const r = JSON.parse(x.responseText); x.status < 300 ? ok(r) : no(new Error(r.error)) } catch { no(new Error('The upload failed. Try again.')) } }
    x.onerror = () => no(new Error('The upload was interrupted. Try again.')); x.onabort = () => no(new DOMException('', 'AbortError'))
    x.send(file)
  })
  return { done, cancel: () => x.abort() }
}
