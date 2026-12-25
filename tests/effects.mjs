// Frame rate with each effect switched on, three seconds each. Run it alone; it measures this computer.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { startServer, until } from './server.ts'
import { launch, signUp } from './browser.mjs'
const s = await startServer(4950), b = await launch(), p = await (await b.newContext({ viewport: { width: 1360, height: 820 } })).newPage()
await signUp(p, s.url); await p.goto(s.url + '/record'); await p.waitForFunction(() => window.__recorder?.state.camera === 'on')
await p.evaluate(() => window.__recorder.setPrefs({ countdown: false, floating: false })); await p.getByRole('button', { name: 'Start recording' }).click(); await p.waitForFunction(() => window.__recorder.state.phase === 'recording', null, { timeout: 15000 })
const marks = await p.evaluate(async () => {
  const r = window.__recorder, w = ms => new Promise(f => setTimeout(f, ms)), marks = [], step = async (name, on, off) => { on(); marks.push([name, r.elapsed()]); await w(3000); off() }
  await step('starting', () => {}, () => {}); await step('nothing on', () => {}, () => {})
  await step('two blur boxes', () => r.setBlurs([{ id: 'a', x: 0.1, y: 0.1, w: 0.3, h: 0.3 }, { id: 'b', x: 0.5, y: 0.5, w: 0.2, h: 0.2 }]), () => r.setBlurs([]))
  await step('filter and auto light', () => r.setPrefs({ filter: 'vivid', autoLight: true }), () => r.setPrefs({ filter: 'none', autoLight: false }))
  await step('drawing', () => { let i = 0; const t = setInterval(() => { r.stroke('s', 0.2 + i / 400, 0.5 + Math.sin(i / 9) / 5); if (++i > 170) clearInterval(t) }, 16) }, () => r.endStroke('s'))
  await step('confetti', () => { r.confetti(); setTimeout(() => r.confetti(), 1500) }, () => {})
  await step('camera full screen', () => r.toggleFull(), () => r.toggleFull())
  marks.push(['end', r.elapsed()]); r.stop(); return marks
})
await p.waitForURL('**/share/**'); const id = p.url().match(/share\/(\w+)/)[1]
await until(() => p.evaluate(id => fetch('/api/videos/' + id).then(r => r.json()).then(v => v.status === 'ready'), id))
const t = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', path.join(s.dir, 'videos', id, 'original.mp4')]).toString().trim().split(/\r?\n/).map(parseFloat)
for (let i = 0; i < marks.length - 1; i++) { const [name, a] = marks[i], z = marks[i + 1][1]; console.log(`${name.padEnd(24)} ${(t.filter(x => x >= a && x < z).length / (z - a)).toFixed(1)} frames a second`) }
await b.close(); await s.stop()
