import '@fontsource-variable/hanken-grotesk'
import '@fontsource-variable/bricolage-grotesque'
import './styles.css'
import { Component, lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router'
import { api, message } from './api'
import { AppContext, setTheme, getTheme, useApp, type Boot } from './lib'
import { Button, Empty, Spinner, Toasts } from './ui/kit'
import { AuthPage, Welcome } from './pages/Auth'
import { Library } from './pages/Library'

const Record = lazy(() => import('./pages/Record'))
const Share = lazy(() => import('./pages/Share'))
const Embed = lazy(() => import('./pages/Embed'))
const Edit = lazy(() => import('./pages/Edit'))
const Settings = lazy(() => import('./pages/Settings'))
const Notifications = lazy(() => import('./pages/Notifications'))

function Members({ children }: { children: ReactNode }) {
  const { boot } = useApp(), at = useLocation()
  return boot.user ? children : <Navigate to={boot.needsSetup ? '/' : `/login?next=${encodeURIComponent(at.pathname + at.search)}`} replace />
}
function App() {
  const [boot, set] = useState<Boot | null>(null), [error, fail] = useState('')
  const refresh = useCallback(async () => { try { set(await api<Boot>('GET', '/api/bootstrap')); fail('') } catch (e) { fail(message(e)) } }, [])
  useEffect(() => {
    refresh()
    const mq = matchMedia('(prefers-color-scheme: dark)'), f = () => setTheme(getTheme())
    mq.addEventListener('change', f); return () => mq.removeEventListener('change', f)
  }, [refresh])
  if (error && !boot) return <Empty title="Ideoz is not answering" action={<Button kind="primary" onClick={refresh}>Try again</Button>}>{error}</Empty>
  if (!boot) return <Spinner />
  return (
    <AppContext value={{ boot, refresh }}>
      <BrowserRouter>
        <Suspense fallback={<Spinner />}>
          <Routes>
            <Route path="/" element={boot.user ? <Navigate to="/library" replace /> : <Welcome />} />
            <Route path="/login" element={<AuthPage mode="login" />} />
            <Route path="/join/:token" element={<AuthPage mode="join" />} />
            {['/library', '/library/folder/:folder', '/archive', '/shared', '/later', '/history', '/search'].map(p => <Route key={p} path={p} element={<Members><Library /></Members>} />)}
            <Route path="/record" element={<Members><Record /></Members>} />
            <Route path="/edit/:id" element={<Members><Edit /></Members>} />
            <Route path="/settings" element={<Members><Settings /></Members>} />
            <Route path="/notifications" element={<Members><Notifications /></Members>} />
            <Route path="/share/:id" element={<Share />} />
            <Route path="/embed/:id" element={<Embed />} />
            <Route path="*" element={<Empty title="Nothing here" action={<a className="btn primary" href="/">Go to your library</a>}>That address does not lead anywhere.</Empty>} />
          </Routes>
        </Suspense>
        <Toasts />
      </BrowserRouter>
    </AppContext>
  )
}
/** A crash in one screen should offer a way out, not a blank page. */
class Safety extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) { return { error } }
  render() { return this.state.error ? <Empty title="This screen stopped working" action={<Button kind="primary" onClick={() => location.reload()}>Reload</Button>}>{this.state.error.message}</Empty> : this.props.children }
}
createRoot(document.getElementById('root')!).render(<Safety><App /></Safety>)
