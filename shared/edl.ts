import type { Clip, Segment } from './types.ts'

export const MIN_CLIP = 0.05
const round = (n: number) => Math.round(n * 1000) / 1000

export const clipLength = (c: Clip) => c.end - c.start
export const totalLength = (clips: Clip[]) => round(clips.reduce((sum, c) => sum + clipLength(c), 0))

/** Turn "remove these ranges" into "keep these clips". Ranges may overlap or arrive in any order. */
export function clipsFromCuts(src: string, duration: number, cuts: { start: number; end: number }[]): Clip[] {
  const sorted = cuts
    .map(c => ({ start: Math.max(0, c.start), end: Math.min(duration, c.end) }))
    .filter(c => c.end > c.start)
    .sort((a, b) => a.start - b.start)
  const keep: Clip[] = []
  let at = 0
  for (const cut of sorted) {
    if (cut.start - at >= MIN_CLIP) keep.push({ src, start: round(at), end: round(cut.start) })
    at = Math.max(at, cut.end)
  }
  if (duration - at >= MIN_CLIP) keep.push({ src, start: round(at), end: round(duration) })
  return keep
}

/** Where a moment of an original ends up in the finished video, or null if it was cut. */
export function sourceToOutput(clips: Clip[], src: string, t: number): number | null {
  let at = 0
  for (const c of clips) {
    if (c.src === src && t >= c.start - 1e-6 && t <= c.end + 1e-6) return round(at + (t - c.start))
    at += clipLength(c)
  }
  return null
}

/** The clip and original moment showing at a moment of the finished video. */
export function outputToSource(clips: Clip[], t: number): { index: number; src: string; t: number } | null {
  let at = 0
  for (let i = 0; i < clips.length; i++) {
    const len = clipLength(clips[i])
    if (t < at + len || i === clips.length - 1) {
      return { index: i, src: clips[i].src, t: round(clips[i].start + Math.min(len, Math.max(0, t - at))) }
    }
    at += len
  }
  return null
}

/** Move a timestamp from one edit to another. Falls to the nearest kept moment if its own was cut. */
export function remapTime(from: Clip[], to: Clip[], t: number): number {
  const s = outputToSource(from, t)
  if (!s) return 0
  const direct = sourceToOutput(to, s.src, s.t)
  if (direct !== null) return direct
  let at = 0, best = 0, bestGap = Infinity
  for (const c of to) {
    if (c.src === s.src) {
      for (const [edge, out] of [[c.start, at], [c.end, at + clipLength(c)]] as const) {
        if (Math.abs(edge - s.t) < bestGap) { bestGap = Math.abs(edge - s.t); best = out }
      }
    }
    at += clipLength(c)
  }
  return round(best)
}

/** Transcript of each original → transcript of the finished video. */
export function mapSegments(clips: Clip[], bySource: Record<string, Segment[]>): Segment[] {
  const out: Segment[] = []
  let at = 0
  for (const c of clips) {
    for (const s of bySource[c.src] ?? []) {
      const start = Math.max(s.start, c.start), end = Math.min(s.end, c.end)
      // Keep a line only when at least half of it survived the cut, so a trimmed word does not linger.
      if (end - start < (s.end - s.start) / 2 || end <= start) continue
      out.push({ start: round(at + start - c.start), end: round(at + end - c.start), text: s.text })
    }
    at += clipLength(c)
  }
  return out
}

/** Remove [from, to) of the finished video from the clip list. */
export function removeRange(clips: Clip[], from: number, to: number): Clip[] {
  const out: Clip[] = []
  let at = 0
  for (const c of clips) {
    const len = clipLength(c), a = Math.max(0, from - at), b = Math.min(len, to - at)
    if (b <= 0 || a >= len) out.push(c)
    else {
      if (a >= MIN_CLIP) out.push({ ...c, end: round(c.start + a) })
      if (len - b >= MIN_CLIP) out.push({ ...c, start: round(c.start + b) })
    }
    at += len
  }
  return out
}

export function splitAt(clips: Clip[], t: number): Clip[] {
  const out: Clip[] = []
  let at = 0
  for (const c of clips) {
    const len = clipLength(c), p = t - at
    if (p >= MIN_CLIP && len - p >= MIN_CLIP) out.push({ ...c, end: round(c.start + p) }, { ...c, start: round(c.start + p) })
    else out.push(c)
    at += len
  }
  return out
}

export function insertAt(clips: Clip[], add: Clip[], t: number): Clip[] {
  const split = splitAt(clips, t)
  let at = 0, i = 0
  while (i < split.length && at + clipLength(split[i]) <= t + MIN_CLIP) at += clipLength(split[i++])
  return [...split.slice(0, i), ...add, ...split.slice(i)]
}

export function isUntouched(clips: Clip[], src: string, duration: number): boolean {
  return clips.length === 1 && clips[0].src === src && clips[0].start <= 0.01 && clips[0].end >= duration - 0.06
}

/** Remove a stretch of an original wherever it is used. */
export function removeSource(clips: Clip[], src: string, from: number, to: number): Clip[] {
  return clips.flatMap(c => {
    if (c.src !== src || to <= c.start || from >= c.end) return [c]
    const parts: Clip[] = []
    if (from - c.start >= MIN_CLIP) parts.push({ ...c, end: round(from) })
    if (c.end - to >= MIN_CLIP) parts.push({ ...c, start: round(to) })
    return parts
  })
}
/** Bring a removed stretch of an original back, next to its neighbours. */
export function restoreSource(clips: Clip[], src: string, from: number, to: number): Clip[] {
  let before = -1, after = -1
  clips.forEach((c, i) => {
    if (c.src !== src) return
    if (c.end <= from + 0.02 && (before < 0 || c.end >= clips[before].end)) before = i
    if (c.start >= to - 0.02 && (after < 0 || c.start < clips[after].start)) after = i
  })
  const add = { src, start: round(from), end: round(to) }, at = before >= 0 ? before + 1 : after >= 0 ? after : clips.length
  const out = [...clips.slice(0, at), add, ...clips.slice(at)]
  for (const i of [at, at - 1]) {
    const a = out[i], b = out[i + 1]
    if (a && b && a.src === b.src && Math.abs(a.end - b.start) < 0.03) out.splice(i, 2, { src, start: a.start, end: b.end })
  }
  return out
}
