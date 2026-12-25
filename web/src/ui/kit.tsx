import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { dropToast, useToasts } from '../lib'

export const Mark = ({ size = 28 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
    <rect width="32" height="32" rx="8" fill="var(--mark, #0a7a5c)" />
    <path d="M14.2 23H9.5A2.5 2.500 0 0 1 7 20.500v-9A2.500 2.500 0 0 1 9.500 9h13a2.500 2.500 0 0 1 2.500 2.500v3.200" fill="none" stroke="#fff" strokeWidth="2.400" strokeLinecap="round" />
    <circle cx="21.200" cy="20.800" r="4.300" fill="#ffc247" />
  </svg>
)
export const Logo = () => <span className="logo"><Mark />Ideoz</span>

export function Button({ kind = 'plain', icon, children, className = '', ...p }: { kind?: 'primary' | 'plain' | 'ghost' | 'rec' | 'danger'; icon?: ReactNode } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...p} className={`btn ${kind} ${className}`}>{icon}{children !== undefined && <span>{children}</span>}</button>
}
export function IconButton({ label, children, className = '', ...p }: { label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" aria-label={label} data-tip={label} {...p} className={`icon-btn ${className}`}>{children}</button>
}

const HUES = ['#0a7a5c', '#2a6fb0', '#c2542f', '#8a5a00', '#7a4a86', '#3b6b1f']
export function Avatar({ person, size = 32 }: { person: { name: string; avatar?: string | null; id?: string | null }; size?: number }) {
  const s = { width: size, height: size, fontSize: size * 0.4 }
  if (person.avatar) return <img className="avatar" src={person.avatar} alt="" style={s} />
  const hue = HUES[[...person.name].reduce((a, c) => a + c.charCodeAt(0), 0) % HUES.length]
  return <span className="avatar" style={{ ...s, background: hue }} aria-hidden="true">{person.name.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase()}</span>
}

export function Switch({ on, onChange, label, hint, disabled }: { on: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: ReactNode; disabled?: boolean }) {
  return (
    <label className={`switch-row ${disabled ? 'off' : ''}`}>
      <span><b>{label}</b>{hint && <small>{hint}</small>}</span>
      <input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={e => onChange(e.target.checked)} />
    </label>
  )
}
export function Choice<T extends string | number>({ value, options, onChange, label }: { value: T; options: { value: T; label: ReactNode; title?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="choice" role="radiogroup" aria-label={label}>
      {options.map(o => <button type="button" key={o.value} role="radio" aria-checked={o.value === value} title={o.title} aria-label={o.title} onClick={() => onChange(o.value)}>{o.label}</button>)}
    </div>
  )
}

export function Modal({ title, onClose, children, wide, footer }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId()
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); return () => d.close() }, [])
  return (
    <dialog ref={ref} className={`modal ${wide ? 'wide' : ''}`} aria-labelledby={id} onCancel={e => { e.preventDefault(); onClose() }}
      onPointerDown={e => { if (e.target === ref.current) onClose() }} onKeyDown={e => e.stopPropagation()}>
      <div className="modal-in">
        <header><h2 id={id}>{title}</h2><IconButton label="Close" onClick={onClose}><X size={18} /></IconButton></header>
        <div className="modal-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </dialog>
  )
}

export interface Item { label: string; icon?: ReactNode; run: () => void; danger?: boolean; checked?: boolean }
export function Menu({ button, items, align = 'end', label, className = '' }: { button: ReactNode; items: (Item | null | false)[]; align?: 'start' | 'end'; label: string; className?: string }) {
  const [open, setOpen] = useState(false), ref = useRef<HTMLDivElement>(null), [up, setUp] = useState(false)
  useEffect(() => {
    if (!open) return
    const doc = ref.current!.ownerDocument
    const away = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    doc.addEventListener('pointerdown', away)
    ref.current!.querySelector<HTMLElement>('[role^=menuitem]')?.focus()
    return () => doc.removeEventListener('pointerdown', away)
  }, [open])
  const key = (e: React.KeyboardEvent) => {
    if (!open) return
    if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); ref.current!.querySelector<HTMLElement>('button')?.focus() }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const all = [...ref.current!.querySelectorAll<HTMLElement>('[role^=menuitem]')], i = all.indexOf(e.target as HTMLElement)
      all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
    }
  }
  return (
    <div className={`menu ${className}`} ref={ref} onKeyDown={key} onClick={e => e.stopPropagation()}>
      <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label={label} className="menu-btn" onClick={e => {
        e.preventDefault()
        const r = e.currentTarget.getBoundingClientRect(), h = e.currentTarget.ownerDocument.defaultView!.innerHeight
        setUp(r.bottom + items.length * 38 + 20 > h && r.top > h / 2); setOpen(o => !o)
      }}>{button}</button>
      {open && <div role="menu" className={`menu-list ${align} ${up ? 'up' : ''}`}>
        {items.map((it, i) => it === null ? <hr key={i} /> : it && (
          <button type="button" role={it.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={it.checked} key={i} className={it.danger ? 'danger' : ''} onClick={e => { e.preventDefault(); setOpen(false); it.run() }}>{it.icon}{it.label}{it.checked && <i className="tick" />}</button>
        ))}
      </div>}
    </div>
  )
}

export function Confirm({ title, text, yes, danger, onYes, onClose }: { title: string; text: ReactNode; yes: string; danger?: boolean; onYes: () => void; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind={danger ? 'danger' : 'primary'} autoFocus onClick={() => { onClose(); onYes() }}>{yes}</Button></>}>
      <p>{text}</p>
    </Modal>
  )
}
export function Prompt({ title, label, value = '', yes, onYes, onClose }: { title: string; label: string; value?: string; yes: string; onYes: (v: string) => void; onClose: () => void }) {
  const [v, set] = useState(value)
  const go = () => { if (v.trim()) { onClose(); onYes(v.trim()) } }
  return (
    <Modal title={title} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!v.trim()} onClick={go}>{yes}</Button></>}>
      <Field label={label}><input autoFocus value={v} maxLength={200} onFocus={e => e.target.select()} onChange={e => set(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') go() }} /></Field>
    </Modal>
  )
}
export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}
export const Spinner = ({ label = 'Loading' }: { label?: string }) => <div className="spinner" role="status" aria-label={label}><i /></div>
export function Empty({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <div className="empty"><div className="empty-art" aria-hidden="true"><i /><b /></div><h2>{title}</h2><p>{children}</p>{action}</div>
}
export function Toasts() {
  const list = useToasts()
  return <div className="toasts" role="status" aria-live="polite">{list.map(t => (
    <div key={t.id} className={`toast ${t.bad ? 'bad' : ''}`}>{t.text}
      {t.action && <button type="button" onClick={() => { dropToast(t.id); t.action!.run() }}>{t.action.label}</button>}
      <button type="button" aria-label="Dismiss" onClick={() => dropToast(t.id)}><X size={14} /></button></div>
  ))}</div>
}
