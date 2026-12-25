// Builds the website when its source is newer than the last build, then starts the server. With --open it also opens the browser.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..'), built = path.join(root, 'web/dist/index.html')
if (Number(process.versions.node.split('.')[0]) < 24) { console.error(`Ideoz needs Node.js 24 or newer. You have ${process.version}. Get it from https://nodejs.org`); process.exit(1) }
const url = `http://localhost:${process.env.PORT ?? 4000}`, running = () => fetch(url + '/api/bootstrap').then(r => r.ok, () => false)
const open = () => { if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore' }); else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { stdio: 'ignore' }) }
if (process.argv.includes('--open') && await running()) { console.log('Ideoz is already running.'); open(); await new Promise(r => setTimeout(r, 1000)); process.exit(0) }
const run = (cmd, args) => { const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' }); if (r.status) process.exit(r.status ?? 1) }
if (!fs.existsSync(path.join(root, 'node_modules/express'))) { console.log('First run: installing…'); run('npm', ['install']) }
const newest = d => fs.readdirSync(d, { withFileTypes: true }).reduce((m, e) => e.name === 'dist' || e.name === 'node_modules' ? m : Math.max(m, e.isDirectory() ? newest(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).mtimeMs), 0)
if (!fs.existsSync(built) || Math.max(newest(path.join(root, 'web')), newest(path.join(root, 'shared'))) > fs.statSync(built).mtimeMs) { console.log('Building the website…'); run('npx', ['vite', 'build', '--logLevel', 'warn']) }
await import('../server/index.ts')
if (process.argv.includes('--open')) { for (let i = 0; i < 50 && !await running(); i++) await new Promise(r => setTimeout(r, 200)); open(); console.log('Keep this window open while you use Ideoz.') }
