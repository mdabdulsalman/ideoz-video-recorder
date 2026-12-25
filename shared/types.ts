export type Privacy = 'public' | 'workspace' | 'restricted'
export type VideoStatus = 'recording' | 'processing' | 'ready' | 'failed'
export type EmailGate = 'none' | 'ask' | 'require'

export interface VideoSettings {
  comments: boolean
  reactions: boolean
  downloads: boolean
  transcript: boolean
  showViews: boolean
  notify: boolean
  speed: number
  emailGate: EmailGate
}

export const DEFAULT_SETTINGS: VideoSettings = {
  comments: true, reactions: true, downloads: true, transcript: true,
  showViews: true, notify: true, speed: 1, emailGate: 'none',
}

export interface Cta { label: string; url: string; color: string; when: 'always' | 'end' }
export interface Chapter { t: number; title: string }

/** One piece of the finished video. `src` is a video id; `start`/`end` are seconds in that video's original. */
export interface Clip { src: string; start: number; end: number }

export interface Person { id: string; name: string; avatar: string | null }
export interface User extends Person { email: string; role: 'admin' | 'member'; defaults: VideoSettings; defaultPrivacy: Privacy }

export interface VideoCard {
  id: string; title: string; status: VideoStatus; progress: number; duration: number; createdAt: number
  privacy: Privacy; hasPassword: boolean; owner: Person; mine: boolean; folderId: string | null; archived: boolean
  views: number; comments: number; reactions: number; version: number; hasThumb: boolean; hasPreview: boolean
  watchLater: boolean; tags: string[]
}

export interface Comment {
  id: string; parentId: string | null; author: string; authorId: string | null; avatar: string | null
  t: number | null; body: string; createdAt: number; edited: boolean; mine: boolean
}
export interface Reaction { id: string; emoji: string; t: number; author: string; mine: boolean }
export interface Segment { start: number; end: number; text: string }
export interface Transcript { status: 'none' | 'queued' | 'running' | 'ready' | 'failed'; segments: Segment[]; error?: string | null }

export interface VideoDetail extends VideoCard {
  description: string; width: number; height: number; size: number; settings: VideoSettings; cta: Cta | null
  chapters: Chapter[]; hasAudio: boolean; hasSprite: boolean; edited: boolean; error: string | null
  commentList: Comment[]; reactionList: Reaction[]; transcript: Transcript; sharedWith: string[]; canDownload: boolean
}

export const EMOJIS = ['😂', '😍', '😮', '🙌', '👍', '👎']
export const SPEEDS = [0.8, 1, 1.2, 1.5, 1.7, 2, 2.5]
export const VIEW_BUCKETS = 100
