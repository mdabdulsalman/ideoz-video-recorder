import { useParams, useSearchParams } from 'react-router'
import { ArrowUpRight } from 'lucide-react'
import { parseTime } from '../../../shared/format'
import type { VideoDetail } from '../../../shared/types'
import { useData, useTitle } from '../lib'
import { Avatar, Empty, Spinner } from '../ui/kit'
import { Player } from '../ui/Player'
import { Gate } from './Gate'

export default function Embed() {
  const { id = '' } = useParams(), [q] = useSearchParams(), on = (k: string) => ['1', 'true'].includes(q.get(k) ?? '')
  const { data: v, error, reload } = useData<VideoDetail>(`/api/videos/${id}`)
  useTitle(v?.title ?? 'Video')
  if (error && !v) return <div className="embed gate"><Gate id={id} error={error} onOpen={reload} /></div>
  if (!v) return <div className="embed"><Spinner /></div>
  if (v.status !== 'ready') return <div className="embed gate"><Empty title={v.status === 'failed' ? 'This video could not be processed' : 'Still processing'}>{v.status === 'failed' ? 'Ask the owner to try again.' : 'Reload in a moment.'}</Empty></div>
  return (
    <div className="embed">
      <Player video={v} startAt={parseTime(q.get('t'))} autoplay={on('autoplay')} muted={on('muted')} hideSpeed={on('hide_speed')} top={!on('hideEmbedTopBar') && (
        <div className="embed-top">{!on('hide_owner') && <Avatar person={v.owner} size={34} />}<span>{!on('hide_title') && <b>{v.title}</b>}{!on('hide_owner') && <small>{v.owner.name}</small>}</span>
          {!on('hide_share') && <a href={`/share/${v.id}`} target="_blank" rel="noreferrer">Open<ArrowUpRight size={15} /></a>}</div>)} />
    </div>
  )
}
