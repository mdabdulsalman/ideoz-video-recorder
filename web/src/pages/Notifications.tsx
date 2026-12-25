import { useEffect } from 'react'
import { Link } from 'react-router'
import { api } from '../api'
import { clock } from '../../../shared/format'
import { ago, useData, useTitle } from '../lib'
import { Avatar, Empty, Spinner } from '../ui/kit'
import { Shell } from '../ui/Shell'

interface Note { id: string; type: string; actor: string; body: string; t: number | null; createdAt: number; readAt: number | null; videoId: string; title: string; hasThumb: number; version: number }
const VERB: Record<string, string> = { comment: 'commented on', reply: 'replied on', reaction: 'reacted to', view: 'watched', shared: 'shared with you:' }
export default function Notifications() {
  const { data, loading } = useData<{ items: Note[]; unread: number }>('/api/notifications')
  useTitle('Notifications')
  useEffect(() => { if (data?.unread) api('POST', '/api/notifications/read').catch(() => {}) }, [data])
  return <Shell><div className="head"><h1>Notifications</h1></div>
    {loading ? <Spinner /> : !data?.items.length ? <Empty title="All quiet">Comments, reactions and first views of your videos show up here.</Empty>
      : <ul className="notes">{data.items.map(n => <li key={n.id} className={n.readAt ? '' : 'unread'}><Link to={`/share/${n.videoId}${n.t ? `?t=${Math.floor(n.t)}` : ''}`}><Avatar person={{ name: n.actor }} size={36} />
        <span><b>{n.actor}</b> {VERB[n.type]} <b>{n.title}</b>{n.body && <q>{n.body}</q>}<small>{ago(n.createdAt)}{n.t ? `, at ${clock(n.t)}` : ''}</small></span>{!!n.hasThumb && <img src={`/media/${n.videoId}/thumb.jpg?v=${n.version}`} alt="" loading="lazy" />}</Link></li>)}</ul>}</Shell>
}
