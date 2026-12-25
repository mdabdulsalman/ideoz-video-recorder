// Real screen capture in plain Chrome, without the browser test tool's "keep everything awake" switches.
// It records its own moving test page, shared as a tab, a window or the whole screen, while the recorder is
// visible, behind another tab, or minimised, and then counts what ended up in the file. Add 'busy' for a page that redraws as fast as the display can.
// Windows appear on the screen while it runs. Run it alone:  node tests/capture.mjs [port] [case ...]
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { startServer } from './server.ts'

const port = +(process.argv[2] ?? 4891), cases = process.argv.length > 3 ? process.argv.slice(3) : ['tab+minimised', 'window+othertab', 'screen+minimised'], TARGET = 'IdeozTestTarget', dbg = port + 100
const wait = ms => new Promise(r => setTimeout(r, ms)), prof = path.join(os.tmpdir(), `ideoz-prof-${port}`), CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const page = `data:text/html,<title>${TARGET}</title><body style="margin:0;background:white;overflow:hidden"><p style="font:28px sans-serif;margin:40px">Account number 4417 1234 5678 9113, balance 2,480.16</p><div id=a style="position:absolute;top:200px;width:300px;height:300px;background:crimson"></div><script>let c=0;const l=n=>{if(c++%25(location.hash?1:4)==0){a.style.left=(n/2%25700)+"px";window.k=(window.k||0)+1}requestAnimationFrame(l)};l(0)</script>`
const PICK = { tab: `--auto-select-tab-capture-source-by-title=${TARGET}`, window: `--auto-select-window-capture-source-by-title=${TARGET}`, screen: '--auto-select-desktop-capture-source=creen' }
const conn = url => new Promise(r => { const w = new WebSocket(url), waiting = new Map(); let n = 0; w.onmessage = e => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m) }; w.onopen = () => r((method, params = {}) => new Promise(ok => { waiting.set(++n, m => ok(m.error ? { error: m.error } : m.result)); w.send(JSON.stringify({ id: n, method, params })) })) })
const s = await startServer(port)
let failed = 0, signedUp = false
for (const spec of cases) {
  const has = o => spec.split('+').includes(o), kind = ['tab', 'window', 'screen'].find(has) ?? 'tab'
  fs.rmSync(prof, { recursive: true, force: true })
  const chrome = spawn(CHROME, [`--user-data-dir=${prof}`, `--remote-debugging-port=${dbg}`, '--no-first-run', '--no-default-browser-check', '--no-proxy-server', '--use-fake-device-for-media-stream', PICK[kind], 'about:blank'], { stdio: 'ignore' })
  let br
  try {
    let v; for (let i = 0; i < 60 && !v; i++) { await wait(200); v = await fetch(`http://127.0.0.1:${dbg}/json/version`).then(r => r.json()).catch(() => null) }
    br = await conn(v.webSocketDebuggerUrl)
    await br('Browser.grantPermissions', { origin: s.url, permissions: ['audioCapture', 'videoCapture', 'clipboardReadWrite', 'clipboardSanitizedWrite'] })
    const open = async (url, bounds) => {
      const { targetId } = await br('Target.createTarget', { url, newWindow: true }), c = await conn(`ws://127.0.0.1:${dbg}/devtools/page/${targetId}`), { windowId } = await br('Browser.getWindowForTarget', { targetId })
      const js = async e => { const r = await c('Runtime.evaluate', { expression: e, awaitPromise: true, userGesture: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result?.value }
      const place = b => br('Browser.setWindowBounds', { windowId, bounds: b }); await place(bounds)
      return { targetId, c, js, place }
    }
    const target = await open(page + (has('busy') ? '#busy' : ''), { left: 0, top: 0, width: 810, height: 800 }), p = await open(s.url, { left: 820, top: 0, width: 810, height: 800 })
    if (kind === 'screen') { await target.place({ windowState: 'fullscreen' }); await target.c('Page.bringToFront') } // so that nothing else on the screen is recorded
    await wait(600)
    for (let i = 0; i < 50 && !(await p.js(`location.origin`).catch(() => '')).startsWith('http'); i++) await wait(100)
    await p.js(`fetch('/api/auth/${signedUp ? 'login' : 'signup'}',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:'Mira Stone',email:'mira@example.test',password:'local-test-only-1'})}).then(r=>r.status)`); signedUp = true
    await p.c('Page.navigate', { url: s.url + '/record' }); await wait(500)
    for (let i = 0; i < 60 && !(await p.js(`window.__recorder?.state.camera === 'on'`).catch(() => 0)); i++) await wait(150)
    await p.js(`window.__recorder.setPrefs({countdown:false,surface:'${{ tab: 'browser', window: 'window', screen: 'monitor' }[kind]}',floating:${!has('nofloat')},cameraOn:true${has('1440') ? ",quality:'1440'" : ''}})`)
    await p.js(`document.querySelector('.start').click()`)
    for (let i = 0; i < 80 && (await p.js(`window.__recorder.state.phase`)) !== 'recording'; i++) await wait(100)
    const st = await p.js(`JSON.stringify([window.__recorder.state.phase,window.__recorder.state.error,window.__recorder.state.notice])`); if (!st.includes('"recording"')) throw new Error('did not start: ' + st)
    if (has('blur')) await p.js(`window.__recorder.setBlurs([{id:'a',x:0,y:0,w:.5,h:.2}])`)
    if (has('othertab')) await br('Target.createTarget', { url: 'about:blank' })
    if (has('minimised')) await p.place({ windowState: 'minimized' })
    if (kind === 'screen') await target.c('Page.bringToFront')
    await wait(6000)
    const info = JSON.parse(await p.js(`JSON.stringify({hidden:document.hidden,floating:!!window.__recorder.state.pip,captured:(x=>x.displaySurface+' '+x.width+'x'+x.height)(window.__recorder.screen.getVideoTracks()[0].getSettings()),clock:window.__recorder.kept()})`))
    await p.js(`window.__recorder.stop()`)
    let id; for (let i = 0; i < 80 && !id; i++) { await wait(150); id = (await p.js(`location.pathname`)).match(/share\/(\w+)/)?.[1] }
    for (let i = 0; i < 80 && (await p.js(`fetch('/api/videos/${id}').then(r=>r.json()).then(v=>v.status)`)) !== 'ready'; i++) await wait(150)
    const file = path.join(s.dir, 'videos', id, 'original.mp4'), probe = a => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', ...a, '-of', 'csv=p=0', file]).toString().trim()
    const t = probe(['-show_entries', 'packet=pts_time']).split(/\r?\n/).map(parseFloat).sort((a, b) => a - b), seconds = [...Array(Math.floor(t.at(-1))).keys()]
    // Is the picture still changing, or the same frame over and over?
    const prints = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-fps_mode', 'passthrough', '-vf', 'scale=640:-2', '-f', 'framemd5', '-']).toString().split(/\r?\n/).filter(l => l && l[0] !== '#').map(l => l.split(',').at(-1).trim())
    const fresh = seconds.map(k => new Set(prints.filter((_, i) => t[i] >= k && t[i] < k + 1)).size), good = fresh.slice(1).reduce((a, b) => a + b, 0) / (fresh.length - 1) >= 20
    if (!good) failed++
    if (process.env.FRAME) execFileSync('ffmpeg', ['-y', '-v', 'error', '-ss', '4', '-i', file, '-frames:v', '1', path.join(process.env.FRAME, `capture-${spec.replaceAll('+', '-')}.png`)])
    console.log(`${good ? 'ok  ' : 'FAIL'} ${spec.padEnd(20)} ${info.captured}, saved ${probe(['-show_entries', 'stream=width,height']).replace(',', 'x')}, ${t.at(-1).toFixed(1)} s in the file, ${info.clock.toFixed(1)} s on the clock, recorder ${info.hidden ? 'hidden' : 'visible'}${info.floating ? ', floating controls' : ''}\n     different pictures each second: ${fresh.join(' ')}`)
  } catch (e) { failed++; console.log(`FAIL ${spec}\n     ${e.message.split('\n')[0]}`) }
  br?.('Browser.close'); for (let i = 0; i < 25 && chrome.exitCode === null; i++) await wait(100); if (chrome.exitCode === null) chrome.kill(); await wait(400)
}
await s.stop(); try { fs.rmSync(prof, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch {}
process.exit(failed ? 1 : 0)
