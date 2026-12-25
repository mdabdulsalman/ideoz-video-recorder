import { useEffect, useRef, useState } from 'react'
import { SPEEDS, type Person, type Privacy, type VideoSettings } from '../../../shared/types'
import { api } from '../api'
import { copyText, getTheme, oops, setTheme, toast, useApp, useData, useTitle, type Theme } from '../lib'
import { Avatar, Button, Choice, Confirm, Field, Spinner, Switch } from '../ui/kit'
import { Shell } from '../ui/Shell'
import { PRIVACY } from '../ui/ShareDialog'

export default function Settings() {
  const { boot, refresh } = useApp(), u = boot.user!, pic = useRef<HTMLInputElement>(null), [name, setName] = useState(u.name), [theme, look] = useState<Theme>(getTheme()), [pw, setPw] = useState({ currentPassword: '', password: '' })
  useTitle('Settings')
  useEffect(() => { if (location.hash) document.querySelector(location.hash)?.scrollIntoView() }, [])
  const save = async (b: object, done?: string) => { try { await api('PATCH', '/api/me', b); await refresh(); if (done) toast(done); return true } catch (e) { oops(e); return false } }
  const set = (b: Partial<VideoSettings>) => save({ defaults: b })
  const avatar = async (f: Blob) => { try { await api('PUT', '/api/me/avatar', f); await refresh() } catch (e) { oops(e) } }
  return <Shell><div className="head"><h1>Settings</h1></div><div className="settings">
    <section><h2>Profile</h2>
      <div className="row"><Avatar person={u} size={64} /><Button onClick={() => pic.current!.click()}>Change picture</Button>{u.avatar && <Button kind="ghost" onClick={() => avatar(new Blob([]))}>Remove</Button>}<input ref={pic} type="file" accept="image/*" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) avatar(f) }} /></div>
      <form className="copy-row" onSubmit={e => { e.preventDefault(); save({ name }, 'Name saved') }}><Field label="Name"><input value={name} maxLength={80} onChange={e => setName(e.target.value)} /></Field><Button type="submit" disabled={!name.trim() || name === u.name}>Save</Button></form>
      <p className="note">Signed in as {u.email}</p></section>
    <section><h2>Appearance</h2><Choice label="Theme" value={theme} onChange={t => { setTheme(t); look(t) }} options={[{ value: 'system', label: 'Match computer' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} /></section>
    <section><h2>New videos</h2><p className="note">Every new video starts like this. Videos you already have do not change.</p>
      <div className="setting"><b>Who can watch</b><select aria-label="Who can watch" value={u.defaultPrivacy} onChange={e => save({ defaultPrivacy: e.target.value })}>{(Object.keys(PRIVACY) as Privacy[]).map(p => <option key={p} value={p}>{PRIVACY[p].label}</option>)}</select></div>
      <div className="setting"><b>Suggested speed</b><select aria-label="Suggested speed" value={u.defaults.speed} onChange={e => set({ speed: +e.target.value })}>{SPEEDS.map(s => <option key={s} value={s}>{s}×</option>)}</select></div>
      <Switch label="Comments" on={u.defaults.comments} onChange={comments => set({ comments })} /><Switch label="Emoji reactions" on={u.defaults.reactions} onChange={reactions => set({ reactions })} />
      <Switch label="Transcript and captions" on={u.defaults.transcript} onChange={transcript => set({ transcript })} /><Switch label="Downloads" on={u.defaults.downloads} onChange={downloads => set({ downloads })} />
      <Switch label="Notify me about activity" on={u.defaults.notify} onChange={notify => set({ notify })} /></section>
    <Speech admin={u.role === 'admin'} />
    <Team admin={u.role === 'admin'} me={u.id} />
    <section><h2>Password</h2><form className="stack" onSubmit={async e => { e.preventDefault(); if (await save(pw, 'Password changed. Other devices were signed out.')) setPw({ currentPassword: '', password: '' }) }}>
      <Field label="Current password"><input type="password" required autoComplete="current-password" value={pw.currentPassword} onChange={e => setPw({ ...pw, currentPassword: e.target.value })} /></Field>
      <Field label="New password" hint="At least 8 characters"><input type="password" required minLength={8} autoComplete="new-password" value={pw.password} onChange={e => setPw({ ...pw, password: e.target.value })} /></Field><Button type="submit">Change password</Button></form></section>
  </div></Shell>
}

interface SpeechState { state: 'missing' | 'downloading' | 'ready' | 'error'; progress: number; error: string | null; supported: boolean }
function Speech({ admin }: { admin: boolean }) {
  const { data: s, reload } = useData<SpeechState>('/api/speech'), { refresh } = useApp()
  useEffect(() => { if (s?.state !== 'downloading') { if (s?.state === 'ready') refresh(); return } const t = setInterval(reload, 700); return () => clearInterval(t) }, [s?.state, reload])
  return <section id="transcripts"><h2>Transcripts</h2>{!s ? <Spinner /> : !s.supported ? <p className="note">Your FFmpeg does not include speech recognition. Install the full build with <code>winget install Gyan.FFmpeg</code>, then restart Ideoz.</p>
    : s.state === 'ready' ? <p>On. Every new video with sound gets a transcript and captions, made on the computer running Ideoz.</p>
      : <><p>Turn speech into a searchable transcript with captions. This needs a one-time download of a speech model (about 148 MB, from Hugging Face). After that everything runs on the computer running Ideoz, and no audio leaves it.</p>
        {s.state === 'downloading' ? <div className="download" role="progressbar" aria-valuenow={Math.round(s.progress * 100)}><i style={{ width: `${s.progress * 100}%` }} /><span>Downloading {Math.round(s.progress * 100)}%</span></div>
          : admin ? <><Button kind="primary" onClick={async () => { try { await api('POST', '/api/speech/download'); reload() } catch (e) { oops(e) } }}>Download and turn on</Button>{s.error && <p className="form-error">{s.error}</p>}</> : <p className="note">Ask your workspace admin to turn this on.</p>}</>}</section>
}
interface TeamData { workspace: string; invite: string | null; members: (Person & { email: string; role: string })[] }
function Team({ admin, me }: { admin: boolean; me: string }) {
  const { data: d, reload, setData } = useData<TeamData>('/api/team'), { refresh } = useApp(), [gone, setGone] = useState<TeamData['members'][0] | null>(null)
  if (!d) return <section><h2>Team</h2><Spinner /></section>
  const act = async (f: () => Promise<unknown>, done?: string) => { try { await f(); reload(); if (done) toast(done) } catch (e) { oops(e) } }, link = `${location.origin}/join/${d.invite}`
  return <section><h2>Team</h2>
    {admin && <form className="copy-row" onSubmit={e => { e.preventDefault(); act(async () => { await api('PATCH', '/api/team', { workspace: d.workspace }); await refresh() }, 'Workspace renamed') }}><Field label="Workspace name"><input value={d.workspace} maxLength={80} onChange={e => setData({ ...d, workspace: e.target.value })} /></Field><Button type="submit">Save</Button></form>}
    <ul className="people">{d.members.map(m => <li key={m.id}><Avatar person={m} /><span><b>{m.name}</b><small>{m.email}{m.role === 'admin' && ', admin'}</small></span>{admin && m.id !== me && <Button kind="ghost" onClick={() => setGone(m)}>Remove</Button>}</li>)}</ul>
    {admin && (d.invite ? <><div className="copy-row"><input readOnly value={link} aria-label="Invite link" onFocus={e => e.target.select()} /><Button kind="primary" onClick={async () => toast(await copyText(link) ? 'Invite link copied' : 'Copying was blocked')}>Copy invite link</Button></div><p className="note">Anyone with this link can join. <button type="button" className="link" onClick={() => act(() => api('DELETE', '/api/team/invite'), 'Invite link turned off')}>Turn it off</button></p></>
      : <Button onClick={() => act(() => api('POST', '/api/team/invite'))}>Create an invite link</Button>)}
    {gone && <Confirm danger title={`Remove ${gone.name}?`} yes="Remove and delete videos" text="Their account and all of their videos are deleted for good. This cannot be undone." onClose={() => setGone(null)} onYes={() => act(() => api('DELETE', `/api/team/${gone.id}`), 'Removed')} />}
  </section>
}
