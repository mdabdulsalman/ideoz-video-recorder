import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router'
import { Archive, ArchiveRestore, Clock, Copy, Download, Eye, Folder, FolderInput, FolderPlus, Link2, Lock, MessageCircle, MoreHorizontal, Pencil, Share2, Smile, Trash2, X } from 'lucide-react'
import { clock } from '../../../shared/format'
import type { VideoCard } from '../../../shared/types'
import { api } from '../api'
import { ago, copyLink, oops, plural, toast, useData, useTitle } from '../lib'
import { Avatar, Button, Confirm, Empty, IconButton, Menu, Modal, Prompt, Spinner, type Item } from '../ui/kit'
import { NewVideo, Shell } from '../ui/Shell'
import { PRIVACY, ShareDialog } from '../ui/ShareDialog'

interface FolderRow { id: string; name: string; count: number }
type Dialog = { kind: 'share' | 'rename' | 'move' | 'delete'; ids: string[]; value?: string } | { kind: 'folder' } | { kind: 'folder-rename'; folder: FolderRow } | { kind: 'folder-delete'; folder: FolderRow } | null
const SORTS = [['newest', 'Newest first'], ['oldest', 'Oldest first'], ['views', 'Most viewed'], ['longest', 'Longest'], ['title', 'Title']] as const

export function Library() {
  const path = useLocation().pathname, { folder } = useParams(), [query] = useSearchParams(), nav = useNavigate(), q = query.get('q') ?? ''
  const view = path.startsWith('/library') ? 'library' : path.slice(1)
  const [sort, setSort] = useState(() => localStorage.getItem('ideoz.sort') ?? 'newest')
  const list = useData<VideoCard[]>(`/api/videos?${new URLSearchParams({ view: view === 'search' ? 'library' : view, sort, ...(folder && { folder }), ...(view === 'search' && { q }) })}`)
  const folders = useData<FolderRow[]>('/api/folders'), here = folders.data?.find(f => f.id === folder)
  const [picked, pick] = useState<Set<string>>(new Set()), [dialog, open] = useState<Dialog>(null)
  const heading = view === 'search' ? `Results for “${q}”` : view === 'library' ? (folder ? here?.name ?? 'Folder' : 'My library') : { shared: 'Shared with me', later: 'Watch later', history: 'History', archive: 'Archive' }[view]!
  useTitle(heading)
  useEffect(() => { pick(new Set()) }, [path, q])
  // Keep checking while something is still being processed.
  const busy = list.data?.some(v => v.status === 'processing' || v.status === 'recording' || (v.status === 'ready' && !v.hasPreview))
  useEffect(() => { if (!busy) return; const t = setInterval(list.reload, 1500); return () => clearInterval(t) }, [busy, list.reload])

  const videos = list.data ?? [], byId = useMemo(() => new Map(videos.map(v => [v.id, v])), [videos])
  const refresh = () => { pick(new Set()); list.reload(); folders.reload() }
  const each = async (ids: string[], fn: (id: string) => Promise<unknown>, done?: string, undo?: () => void) => {
    try { for (const id of ids) await fn(id); if (done) toast(done, undo ? { action: { label: 'Undo', run: undo } } : {}) } catch (e) { oops(e) }
    refresh()
  }
  const patch = (ids: string[], body: object, done?: string, back?: object) => each(ids, id => api('PATCH', `/api/videos/${id}`, body), done, back && (() => patch(ids, back)))
  const archive = (ids: string[], on: boolean) => patch(ids, { archived: on }, ids.length > 1 ? `${ids.length} videos ${on ? 'archived' : 'restored'}` : on ? 'Video archived' : 'Video restored', { archived: !on })
  const later = (v: VideoCard) => each([v.id], id => api('POST', `/api/videos/${id}/later`, { on: !v.watchLater }), v.watchLater ? 'Removed from Watch later' : 'Added to Watch later')

  const actions = (v: VideoCard): (Item | null | false)[] => [
    { label: 'Copy link', icon: <Link2 size={16} />, run: () => copyLink(v.id) },
    v.mine && { label: 'Share', icon: <Share2 size={16} />, run: () => open({ kind: 'share', ids: [v.id] }) },
    v.mine && { label: 'Rename', icon: <Pencil size={16} />, run: () => open({ kind: 'rename', ids: [v.id], value: v.title }) },
    v.mine && !v.archived && { label: 'Move to folder', icon: <FolderInput size={16} />, run: () => open({ kind: 'move', ids: [v.id] }) },
    { label: v.watchLater ? 'Remove from Watch later' : 'Watch later', icon: <Clock size={16} />, run: () => later(v) },
    v.mine && v.status === 'ready' && { label: 'Duplicate', icon: <Copy size={16} />, run: () => each([v.id], id => api('POST', `/api/videos/${id}/duplicate`), 'Copy made') },
    v.mine && v.status === 'ready' && { label: 'Download', icon: <Download size={16} />, run: () => { location.href = `/media/${v.id}/download` } },
    v.mine && null,
    v.mine && (v.archived ? { label: 'Restore', icon: <ArchiveRestore size={16} />, run: () => archive([v.id], false) } : { label: 'Archive', icon: <Archive size={16} />, run: () => archive([v.id], true) }),
    v.mine && (v.archived || v.status === 'failed') && { label: 'Delete for good', icon: <Trash2 size={16} />, danger: true, run: () => open({ kind: 'delete', ids: [v.id] }) },
  ]
  const ids = [...picked], canPick = view === 'library' || view === 'archive'
  const empty = {
    library: folder ? ['This folder is empty', 'Move videos here from the ⋯ menu on any video.'] : ['Record your first video', 'Pick a screen, press record, and talk it through. You will have a link as soon as you stop.'],
    shared: ['Nothing shared with you yet', 'Videos that teammates open to the workspace, or share with your email, show up here.'],
    later: ['Nothing saved', 'Choose “Watch later” on any video to keep it here.'], history: ['No history yet', 'Videos by other people that you watch are listed here.'],
    archive: ['Archive is empty', 'Archived videos leave your library but their links keep working. You can delete them for good from here.'],
    search: ['No matches', 'Search looks at titles, descriptions, tags and transcripts.'],
  }[view]!
  return (
    <Shell>
      <div className="head">
        <div>{folder && <Link to="/library" className="crumb">My library</Link>}<h1>{heading}</h1></div>
        <div className="row">
          {here && <Menu label="Folder options" button={<><MoreHorizontal size={18} /></>} className="boxed" items={[
            { label: 'Rename folder', icon: <Pencil size={16} />, run: () => open({ kind: 'folder-rename', folder: here }) }, { label: 'Delete folder', icon: <Trash2 size={16} />, danger: true, run: () => open({ kind: 'folder-delete', folder: here }) }]} />}
          {view === 'library' && !folder && <Button icon={<FolderPlus size={17} />} onClick={() => open({ kind: 'folder' })}>New folder</Button>}
          {view !== 'history' && <select aria-label="Sort by" value={sort} onChange={e => { setSort(e.target.value); localStorage.setItem('ideoz.sort', e.target.value) }}>{SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>}
        </div>
      </div>
      {view === 'library' && !folder && !!folders.data?.length && <ul className="folders">{folders.data.map(f => <li key={f.id}><Link to={`/library/folder/${f.id}`}><Folder size={18} /><b>{f.name}</b><small>{f.count}</small></Link></li>)}</ul>}
      {list.loading ? <Spinner /> : list.error ? <Empty title="Could not load your videos" action={<Button onClick={list.reload}>Try again</Button>}>{String(list.error.message)}</Empty>
        : !videos.length ? <Empty title={empty[0]} action={view === 'library' && !folder ? <NewVideo label="Record a video" /> : undefined}>{empty[1]}</Empty>
          : <ul className="grid">{videos.map(v => <Card key={v.id} v={v} actions={actions(v)} picked={picked.has(v.id)} picking={picked.size > 0} canPick={canPick} onPick={() => pick(s => { const n = new Set(s); n.has(v.id) ? n.delete(v.id) : n.add(v.id); return n })} />)}</ul>}
      {picked.size > 0 && <div className="bulk" role="toolbar" aria-label="Selected videos">
        <b>{plural(picked.size, 'video')} selected</b>
        {view === 'archive' ? <><Button icon={<ArchiveRestore size={16} />} onClick={() => archive(ids, false)}>Restore</Button><Button kind="danger" icon={<Trash2 size={16} />} onClick={() => open({ kind: 'delete', ids })}>Delete for good</Button></>
          : <><Button icon={<FolderInput size={16} />} onClick={() => open({ kind: 'move', ids })}>Move</Button><Button icon={<Archive size={16} />} onClick={() => archive(ids, true)}>Archive</Button></>}
        <IconButton label="Clear selection" onClick={() => pick(new Set())}><X size={18} /></IconButton>
      </div>}
      {dialog?.kind === 'share' && <ShareDialog id={dialog.ids[0]} onClose={() => { open(null); list.reload() }} />}
      {dialog?.kind === 'rename' && <Prompt title="Rename video" label="Title" value={dialog.value} yes="Save" onClose={() => open(null)} onYes={title => patch(dialog.ids, { title })} />}
      {dialog?.kind === 'delete' && <Confirm danger title={dialog.ids.length > 1 ? `Delete ${dialog.ids.length} videos for good?` : `Delete “${byId.get(dialog.ids[0])?.title}” for good?`} yes="Delete for good" text="The video, its comments and its link will be gone. This cannot be undone." onClose={() => open(null)} onYes={() => each(dialog.ids, id => api('DELETE', `/api/videos/${id}`), 'Deleted')} />}
      {dialog?.kind === 'folder' && <Prompt title="New folder" label="Name" yes="Create" onClose={() => open(null)} onYes={async name => { try { await api('POST', '/api/folders', { name }); folders.reload() } catch (e) { oops(e) } }} />}
      {dialog?.kind === 'folder-rename' && <Prompt title="Rename folder" label="Name" value={dialog.folder.name} yes="Save" onClose={() => open(null)} onYes={async name => { try { await api('PATCH', `/api/folders/${dialog.folder.id}`, { name }); folders.reload() } catch (e) { oops(e) } }} />}
      {dialog?.kind === 'folder-delete' && <Confirm danger title={`Delete the folder “${dialog.folder.name}”?`} yes="Delete folder" text="The videos inside are kept. They move back to your library." onClose={() => open(null)} onYes={async () => { try { await api('DELETE', `/api/folders/${dialog.folder.id}`); nav('/library') } catch (e) { oops(e) } }} />}
      {dialog?.kind === 'move' && <MoveDialog folders={folders.data ?? []} current={byId.get(dialog.ids[0])?.folderId ?? null} onClose={() => open(null)} onMove={(folderId, name) => patch(dialog.ids, { folderId }, folderId ? `Moved to ${name}` : 'Moved to My library')} />}
    </Shell>
  )
}

function MoveDialog({ folders, current, onMove, onClose }: { folders: FolderRow[]; current: string | null; onMove: (id: string | null, name: string) => void; onClose: () => void }) {
  const [name, set] = useState('')
  const create = async () => { try { const f = await api<FolderRow>('POST', '/api/folders', { name }); onClose(); onMove(f.id, f.name) } catch (e) { oops(e) } }
  const go = (id: string | null, n: string) => { onClose(); onMove(id, n) }
  return (
    <Modal title="Move to folder" onClose={onClose}>
      <ul className="pick-list">
        <li><button type="button" disabled={current === null} onClick={() => go(null, '')}><Folder size={17} />My library</button></li>
        {folders.map(f => <li key={f.id}><button type="button" disabled={current === f.id} onClick={() => go(f.id, f.name)}><Folder size={17} />{f.name}</button></li>)}
      </ul>
      <form className="copy-row" onSubmit={e => { e.preventDefault(); if (name.trim()) create() }}><input value={name} onChange={e => set(e.target.value)} placeholder="New folder name" aria-label="New folder name" /><Button type="submit" disabled={!name.trim()}>Create and move</Button></form>
    </Modal>
  )
}

function Card({ v, actions, picked, picking, canPick, onPick }: { v: VideoCard; actions: (Item | null | false)[]; picked: boolean; picking: boolean; canPick: boolean; onPick: () => void }) {
  const [hover, setHover] = useState(false), P = PRIVACY[v.privacy]
  return (
    <li className={`card ${picked ? 'picked' : ''}`}>
      <Link to={`/share/${v.id}`} className="thumb" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)} onClick={e => { if (picking && canPick) { e.preventDefault(); onPick() } }}>
        {v.hasThumb && <img src={`/media/${v.id}/${hover && v.hasPreview ? 'preview.webp' : 'thumb.jpg'}?v=${v.version}`} alt="" loading="lazy" />}
        {v.status === 'processing' && <span className="state"><i style={{ width: `${Math.max(6, v.progress * 100)}%` }} />Processing</span>}
        {v.status === 'recording' && <span className="state">Recording now</span>}
        {v.status === 'failed' && <span className="state bad">Could not be processed</span>}
        {v.status === 'ready' && <span className="len">{clock(v.duration)}</span>}
      </Link>
      {canPick && <label className="pick"><input type="checkbox" checked={picked} onChange={onPick} aria-label={`Select ${v.title}`} /></label>}
      <div className="card-body">
        {!v.mine && <Avatar person={v.owner} size={26} />}
        <div className="card-text">
          <Link to={`/share/${v.id}`} className="title">{v.title}</Link>
          <small>{!v.mine && <>{v.owner.name} · </>}{ago(v.createdAt)}<span title={v.hasPassword ? `${P.label}, with a password` : P.label}>{v.hasPassword ? <Lock size={13} /> : <P.icon size={13} />}</span></small>
          <small className="counts"><span title="Views"><Eye size={14} />{v.views}</span><span title="Comments"><MessageCircle size={14} />{v.comments}</span><span title="Reactions"><Smile size={14} />{v.reactions}</span></small>
        </div>
        <Menu label={`Options for ${v.title}`} button={<MoreHorizontal size={18} />} items={actions} />
      </div>
    </li>
  )
}
