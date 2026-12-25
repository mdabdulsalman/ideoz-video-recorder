import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, NavLink, useNavigate, useSearchParams } from 'react-router'
import { Archive, Bell, ChevronDown, Clock, Film, History, LogOut, Menu as Burger, Search, Settings, Upload, Users, Video } from 'lucide-react'
import { api } from '../api'
import { oops, uploadFile, useApp, useData } from '../lib'
import { Avatar, Button, IconButton, Logo, Menu } from './kit'

export function NewVideo({ label = 'New video' }: { label?: string }) {
  const nav = useNavigate(), pick = useRef<HTMLInputElement>(null), [progress, set] = useState<number | null>(null), cancel = useRef<() => void>(null)
  const upload = async (file: File) => {
    set(0)
    const u = uploadFile(file, set); cancel.current = u.cancel
    try { const { id } = await u.done; nav(`/share/${id}`) } catch (e) { if ((e as Error).name !== 'AbortError') oops(e) } finally { set(null) }
  }
  if (progress !== null) return <div className="uploading"><span>Uploading {Math.round(progress * 100)}%</span><i style={{ width: `${progress * 100}%` }} /><button type="button" onClick={() => cancel.current?.()}>Cancel</button></div>
  return (
    <div className="new-video">
      <Button kind="primary" icon={<Video size={18} />} onClick={() => nav('/record')}>{label}</Button>
      <Menu label="More ways to add a video" className="split" button={<ChevronDown size={16} />} items={[
        { label: 'Record a video', icon: <Video size={16} />, run: () => nav('/record') },
        { label: 'Upload a video', icon: <Upload size={16} />, run: () => pick.current!.click() },
      ]} />
      <input ref={pick} type="file" accept="video/*,.mkv" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) upload(f) }} />
    </div>
  )
}

export function Shell({ children }: { children: ReactNode }) {
  const { boot } = useApp(), nav = useNavigate(), [q] = useSearchParams(), [open, setOpen] = useState(false)
  const user = boot.user!, search = useRef<HTMLInputElement>(null)
  const notes = useData<{ unread: number }>('/api/notifications')
  useEffect(() => { const t = setInterval(notes.reload, 30_000); return () => clearInterval(t) }, [notes.reload])
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === '/' && !/INPUT|TEXTAREA/.test((e.target as HTMLElement).tagName) && !document.querySelector('dialog[open]')) { e.preventDefault(); search.current?.focus() } }
    addEventListener('keydown', f); return () => removeEventListener('keydown', f)
  }, [])
  const links: [string, ReactNode, string][] = [
    ['/library', <Film size={18} />, 'My library'], ['/shared', <Users size={18} />, 'Shared with me'], ['/later', <Clock size={18} />, 'Watch later'],
    ['/history', <History size={18} />, 'History'], ['/archive', <Archive size={18} />, 'Archive'],
  ]
  const logout = async () => { await api('POST', '/api/auth/logout').catch(() => {}); location.href = '/' }
  return (
    <div className={`shell ${open ? 'nav-open' : ''}`}>
      <aside onClick={e => { if ((e.target as HTMLElement).closest('a')) setOpen(false) }}>
        <Link to="/library" className="home"><Logo /></Link>
        <NewVideo />
        <nav aria-label="Main">
          {links.map(([to, icon, label]) => <NavLink key={to} to={to}>{icon}{label}</NavLink>)}
          <NavLink to="/notifications">{<Bell size={18} />}Notifications{!!notes.data?.unread && <em>{notes.data.unread > 99 ? '99+' : notes.data.unread}</em>}</NavLink>
          <NavLink to="/settings"><Settings size={18} />Settings</NavLink>
        </nav>
        <Menu label="Your account" className="me" align="start" button={<><Avatar person={user} /><span><b>{user.name}</b><small>{boot.workspace}</small></span></>} items={[
          { label: 'Settings', icon: <Settings size={16} />, run: () => { setOpen(false); nav('/settings') } }, { label: 'Sign out', icon: <LogOut size={16} />, run: logout },
        ]} />
      </aside>
      <button type="button" className="scrim" aria-label="Close menu" onClick={() => setOpen(false)} />
      <div className="page">
        <header className="top">
          <IconButton label="Menu" className="burger" onClick={() => setOpen(true)}><Burger size={20} /></IconButton>
          <form role="search" onSubmit={e => { e.preventDefault(); const v = search.current!.value.trim(); nav(v ? `/search?q=${encodeURIComponent(v)}` : '/library') }}>
            <Search size={17} aria-hidden="true" />
            <input ref={search} key={q.get('q') ?? ''} defaultValue={q.get('q') ?? ''} placeholder="Search titles, tags and transcripts" aria-label="Search" /><kbd>/</kbd>
          </form>
        </header>
        {!boot.ffmpeg && <p className="banner bad">FFmpeg is missing, so recordings cannot be finished. Install it with <code>winget install Gyan.FFmpeg</code>, then restart Ideoz.</p>}
        <main>{children}</main>
      </div>
    </div>
  )
}
