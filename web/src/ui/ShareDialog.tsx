import { useEffect, useState } from 'react'
import { Building2, Check, Code, Globe, Link2, Lock, Mail, X } from 'lucide-react'
import { clock } from '../../../shared/format'
import type { Privacy, VideoDetail } from '../../../shared/types'
import { api } from '../api'
import { copyText, oops, shareUrl, toast, useData } from '../lib'
import { Button, Choice, IconButton, Modal, Spinner } from './kit'

export const PRIVACY: Record<Privacy, { label: string; hint: string; icon: typeof Globe }> = {
  public: { label: 'Anyone with the link', hint: 'No account needed. Never listed in search engines.', icon: Globe },
  workspace: { label: 'Workspace members', hint: 'People must sign in to your workspace.', icon: Building2 },
  restricted: { label: 'Only people you add', hint: 'They sign in with the email you add.', icon: Lock },
}

export function ShareDialog({ id, at = 0, onClose, onChange }: { id: string; at?: number; onClose: () => void; onChange?: (v: VideoDetail) => void }) {
  const { data: v, setData, error } = useData<VideoDetail>(`/api/videos/${id}`)
  const [tab, setTab] = useState<'link' | 'embed'>('link'), [useTime, setUseTime] = useState(false), [copied, setCopied] = useState('')
  const [mail, setMail] = useState(''), [pw, setPw] = useState<string | null>(null), [fixed, setFixed] = useState(false)
  useEffect(() => { if (error) { oops(error); onClose() } }, [error])
  if (!v) return <Modal title="Share" onClose={onClose}><Spinner /></Modal>
  const save = async (b: object) => { try { const n = await api<VideoDetail>('PATCH', `/api/videos/${id}`, b); setData(n); onChange?.(n); return true } catch (e) { oops(e); return false } }
  const link = shareUrl(id) + (useTime && at >= 1 ? `?t=${Math.floor(at)}` : '')
  const src = `${location.origin}/embed/${id}`, ratio = v.width ? (v.height / v.width * 100).toFixed(4) : '56.25'
  const embed = fixed ? `<iframe width="640" height="${Math.round(640 * Number(ratio) / 100)}" src="${src}" frameborder="0" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe>`
    : `<div style="position:relative;padding-bottom:${ratio}%;height:0"><iframe src="${src}" frameborder="0" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen style="position:absolute;top:0;left:0;width:100%;height:100%"></iframe></div>`
  const copy = async (what: string, text: string) => { if (await copyText(text)) { setCopied(what); setTimeout(() => setCopied(''), 1800) } else toast('Your browser blocked copying. Select the text and copy it by hand.', { bad: true }) }
  const local = ['localhost', '127.0.0.1'].includes(location.hostname)
  const add = async () => { if (mail.trim() && await save({ sharedWith: [...v.sharedWith, mail.trim()] })) setMail('') }
  const enc = encodeURIComponent
  return (
    <Modal title="Share this video" onClose={onClose}>
      <Choice label="How to share" value={tab} onChange={setTab} options={[{ value: 'link', label: <><Link2 size={15} />Link</> }, { value: 'embed', label: <><Code size={15} />Embed</> }]} />
      {tab === 'link' ? <>
        <div className="copy-row"><input readOnly value={link} aria-label="Video link" onFocus={e => e.target.select()} /><Button kind="primary" icon={copied === 'link' && <Check size={16} />} onClick={() => copy('link', link)}>{copied === 'link' ? 'Copied' : 'Copy link'}</Button></div>
        {local && <p className="note">This address opens only on this computer. To share with other people, put Ideoz on a server (see the README).</p>}
        {at >= 1 && <label className="check"><input type="checkbox" checked={useTime} onChange={e => setUseTime(e.target.checked)} />Start at {clock(at)}</label>}
        {v.mine && <>
          <h3>Who can watch</h3>
          <div className="privacy" role="radiogroup" aria-label="Who can watch">
            {(Object.keys(PRIVACY) as Privacy[]).map(p => { const P = PRIVACY[p]; return (
              <button type="button" role="radio" aria-checked={v.privacy === p} key={p} onClick={() => save({ privacy: p })}><P.icon size={18} /><span><b>{P.label}</b><small>{P.hint}</small></span></button>) })}
          </div>
          {v.privacy === 'restricted' && <>
            <form className="copy-row" onSubmit={e => { e.preventDefault(); add() }}><input type="email" placeholder="name@example.com" aria-label="Email to add" value={mail} onChange={e => setMail(e.target.value)} /><Button type="submit" disabled={!mail.trim()}>Add</Button></form>
            {!!v.sharedWith.length && <ul className="people">{v.sharedWith.map(m => <li key={m}>{m}<IconButton label={`Remove ${m}`} onClick={() => save({ sharedWith: v.sharedWith.filter(x => x !== m) })}><X size={15} /></IconButton></li>)}</ul>}
          </>}
          <div className="pw-row">
            <span><b>Password</b><small>{v.hasPassword ? 'Viewers must enter it before watching.' : 'Ask for a password before the video plays.'}</small></span>
            {pw === null ? <span className="row">{v.hasPassword && <Button kind="ghost" onClick={async () => { if (await save({ password: null })) toast('Password removed') }}>Remove</Button>}<Button onClick={() => setPw('')}>{v.hasPassword ? 'Change' : 'Add'}</Button></span>
              : <form className="row" onSubmit={async e => { e.preventDefault(); if (await save({ password: pw })) { setPw(null); toast('Password saved') } }}><input autoFocus type="password" autoComplete="new-password" minLength={4} aria-label="New password" value={pw} onChange={e => setPw(e.target.value)} /><Button kind="primary" type="submit" disabled={pw.length < 4}>Save</Button></form>}
          </div>
        </>}
        <div className="row send">
          <a className="btn plain" href={`mailto:?subject=${enc(v.title)}&body=${enc(`${v.title}\n${link}`)}`}><Mail size={16} /><span>Email</span></a>
          <a className="btn plain" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${enc(`${v.title} ${link}`)}`}><span>WhatsApp</span></a>
          <a className="btn plain" target="_blank" rel="noreferrer" href={`https://www.linkedin.com/sharing/share-offsite/?url=${enc(link)}`}><span>LinkedIn</span></a>
          <a className="btn plain" target="_blank" rel="noreferrer" href={`https://x.com/intent/post?text=${enc(v.title)}&url=${enc(link)}`}><span>X</span></a>
        </div>
      </> : <>
        <Choice label="Size" value={fixed ? 'fixed' : 'fluid'} onChange={x => setFixed(x === 'fixed')} options={[{ value: 'fluid', label: 'Fits its space' }, { value: 'fixed', label: 'Fixed size' }]} />
        <textarea readOnly rows={5} className="code" value={embed} aria-label="Embed code" onFocus={e => e.target.select()} />
        <div className="row"><Button kind="primary" icon={copied === 'embed' && <Check size={16} />} onClick={() => copy('embed', embed)}>{copied === 'embed' ? 'Copied' : 'Copy code'}</Button></div>
        {v.privacy !== 'public' && <p className="note">Embeds only play for everyone when the video is set to “Anyone with the link”.</p>}
        <p className="note">Add to the address to adjust it: <code>?autoplay=1</code> <code>?muted=1</code> <code>?t=1m20s</code> <code>?hide_title=true</code> <code>?hideEmbedTopBar=true</code></p>
      </>}
    </Modal>
  )
}
