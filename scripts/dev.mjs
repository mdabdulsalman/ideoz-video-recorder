// Development: the server restarts on change, and the website updates live at http://localhost:5173
import { spawn } from 'node:child_process'
const opt = { stdio: 'inherit', shell: process.platform === 'win32', env: { ...process.env, DEV_ORIGIN: 'http://localhost:5173' } }
const kids = [spawn('node', ['--watch', 'server/index.ts'], opt), spawn('npx', ['vite'], opt)]
for (const k of kids) k.on('exit', c => { kids.forEach(x => x.kill()); process.exit(c ?? 0) })
