export function clock(s: number, tenths = false): string {
  s = Math.max(0, Number.isFinite(s) ? s : 0)
  if (!tenths) s = Math.floor(s + 0.001)
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  const ss = tenths ? (Math.floor(sec * 10) / 10).toFixed(1).padStart(4, '0') : String(Math.floor(sec)).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

export function spokenLength(s: number): string {
  s = Math.max(1, Math.round(s))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  return [h && `${h} hr`, m && `${m} min`, !h && sec && `${sec} sec`].filter(Boolean).join(' ')
}

const stamp = (s: number, sep: string) => {
  const ms = Math.round(Math.max(0, s) * 1000)
  const p = (n: number, l = 2) => String(Math.floor(n)).padStart(l, '0')
  return `${p(ms / 3600000)}:${p((ms / 60000) % 60)}:${p((ms / 1000) % 60)}${sep}${p(ms % 1000, 3)}`
}
type Line = { start: number; end: number; text: string }
export const toSrt = (lines: Line[]) =>
  lines.map((l, i) => `${i + 1}\n${stamp(l.start, ',')} --> ${stamp(l.end, ',')}\n${l.text}\n`).join('\n')
export const toVtt = (lines: Line[]) =>
  'WEBVTT\n\n' + lines.map(l => `${stamp(l.start, '.')} --> ${stamp(l.end, '.')}\n${l.text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}\n`).join('\n')

export function parseSrt(srt: string): Line[] {
  const num = (h: string, m: string, s: string, ms: string) => +h * 3600 + +m * 60 + +s + +ms / 1000
  const out: Line[] = []
  for (const block of srt.replace(/\r/g, '').split(/\n\s*\n/)) {
    const m = block.match(/(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)\n([\s\S]*)/)
    if (!m) continue
    const text = m[9].replace(/\s+/g, ' ').trim()
    if (text) out.push({ start: num(m[1], m[2], m[3], m[4]), end: num(m[5], m[6], m[7], m[8]), text })
  }
  return out
}

/** "1m20s", "80s", "80" → 80 */
export function parseTime(v: string | null | undefined): number {
  if (!v) return 0
  const m = v.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s?)?$/)
  return m ? (+(m[1] ?? 0)) * 3600 + (+(m[2] ?? 0)) * 60 + (+(m[3] ?? 0)) : 0
}
