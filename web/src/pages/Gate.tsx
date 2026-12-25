import { useState } from 'react'
import { Link, useLocation } from 'react-router'
import { Lock } from 'lucide-react'
import { api, ApiError, message } from '../api'
import { Button, Empty, Field } from '../ui/kit'

/** What a viewer meets when a video is not simply open: sign in, password, email, or no access. */
export function Gate({ id, error, onOpen }: { id: string; error: ApiError; onOpen: () => void }) {
  const [v, set] = useState(''), [bad, fail] = useState(''), at = useLocation()
  if (error.code === 'password' || error.code === 'email') {
    const pw = error.code === 'password'
    return (
      <main className="auth-solo"><section className="auth-card">
        <span className="gate-icon"><Lock size={22} /></span><h1>{pw ? 'This video has a password' : 'Enter your email to watch'}</h1>
        <p>{pw ? 'Ask the person who sent you the link if you do not have it.' : 'The owner of this video would like to know who is watching.'}</p>
        <form className="auth-form" onSubmit={async e => { e.preventDefault(); fail(''); try { await api('POST', `/api/videos/${id}/unlock`, pw ? { password: v } : { email: v }); onOpen() } catch (x) { fail(message(x)) } }}>
          <Field label={pw ? 'Password' : 'Email'}><input autoFocus required type={pw ? 'password' : 'email'} autoComplete={pw ? 'off' : 'email'} value={v} onChange={e => set(e.target.value)} /></Field>
          {bad && <p className="form-error" role="alert">{bad}</p>}<Button kind="primary" type="submit">Watch video</Button>
        </form></section></main>
    )
  }
  return <Empty title={error.code === 'login' ? 'Sign in to watch' : error.code === 'private' ? 'You do not have access' : error.code === 'missing' ? 'Video not found' : 'This video could not be opened'}
    action={error.code === 'login' ? <Link className="btn primary" to={`/login?next=${encodeURIComponent(at.pathname + at.search)}`}>Sign in</Link> : error.code === 'offline' ? <Button onClick={onOpen}>Try again</Button> : undefined}>{error.message}</Empty>
}
