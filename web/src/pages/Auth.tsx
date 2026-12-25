import { useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { api, message } from '../api'
import { useApp, useData, useTitle } from '../lib'
import { Button, Empty, Field, Logo, Spinner } from '../ui/kit'

function Form({ mode, invite }: { mode: 'login' | 'signup'; invite?: string }) {
  const { refresh } = useApp(), nav = useNavigate(), [q] = useSearchParams()
  const [f, set] = useState({ name: '', email: '', password: '' }), [error, fail] = useState(''), [busy, wait] = useState(false)
  const bind = (k: keyof typeof f) => ({ value: f[k], onChange: (e: any) => set({ ...f, [k]: e.target.value }) })
  const go = async (e: FormEvent) => {
    e.preventDefault(); wait(true); fail('')
    try {
      await api('POST', `/api/auth/${mode}`, { ...f, invite })
      const next = q.get('next')
      nav(next?.startsWith('/') && !next.startsWith('//') ? next : '/library', { replace: true })
      await refresh()
    } catch (e) { fail(message(e)); wait(false) }
  }
  return (
    <form className="auth-form" onSubmit={go}>
      {mode === 'signup' && <Field label="Your name"><input required autoFocus autoComplete="name" {...bind('name')} /></Field>}
      <Field label="Email"><input required type="email" autoFocus={mode === 'login'} autoComplete="email" {...bind('email')} /></Field>
      <Field label="Password" hint={mode === 'signup' ? 'At least 8 characters' : undefined}><input required type="password" minLength={mode === 'signup' ? 8 : undefined} autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} {...bind('password')} /></Field>
      {error && <p className="form-error" role="alert">{error}</p>}
      <Button kind="primary" type="submit" disabled={busy}>{mode === 'signup' ? 'Create account' : 'Sign in'}</Button>
    </form>
  )
}

/** The front door: first-time setup, or the sign-in link once an account exists. */
export function Welcome() {
  const { boot } = useApp()
  useTitle('')
  return (
    <main className="welcome">
      <section className="pitch">
        <Logo />
        <h1>Show it once. Send the link.</h1>
        <p>Record your screen with your face in the corner. The moment you stop, there is a link ready to share, with comments, trimming and a list of who watched.</p>
        <div className="demo" aria-hidden="true">
          <div className="demo-screen"><i /><i /><i /><b /></div>
          <div className="demo-face"><svg viewBox="0 0 64 64"><circle cx="32" cy="25" r="11" /><path d="M10 62c1-15 10-22 22-22s21 7 22 22z" /></svg></div>
          <div className="demo-bar"><span className="dot" />0:42</div>
        </div>
      </section>
      <section className="auth-card">
        {boot.needsSetup
          ? <><h2>Set up your account</h2><p>This is the first account on this Ideoz, so it will be the admin.</p><Form mode="signup" /></>
          : <><h2>Sign in</h2><p>Welcome back to {boot.workspace}.</p><Form mode="login" /></>}
      </section>
    </main>
  )
}
export function AuthPage({ mode }: { mode: 'login' | 'join' }) {
  const { boot } = useApp(), { token } = useParams(), [q] = useSearchParams()
  const invite = useData<{ workspace: string }>(mode === 'join' ? `/api/invite/${token}` : null)
  useTitle(mode === 'join' ? 'Join' : 'Sign in')
  if (boot.user) return <Navigate to={q.get('next') ?? '/library'} replace />
  if (mode === 'join' && invite.loading) return <Spinner />
  if (mode === 'join' && invite.error) return <Empty title="This invite does not work" action={<Link className="btn primary" to="/login">Sign in</Link>}>{message(invite.error)}</Empty>
  return (
    <main className="auth-solo">
      <Logo />
      <section className="auth-card">
        {mode === 'join' ? <><h2>Join {invite.data!.workspace}</h2><p>Make an account to record and share videos with your team.</p><Form mode="signup" invite={token} /><p className="alt">Already have an account? <Link to="/login">Sign in</Link></p></>
          : <><h2>Sign in</h2><p>{boot.workspace}</p><Form mode="login" /><p className="alt">New here? Ask your workspace admin for an invite link.</p></>}
      </section>
    </main>
  )
}
