// Everything on the recording screen, ending in real saved videos that are checked with ffprobe.
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { startServer, until } from './server.ts'
import { launch, near, ok, report, signUp, suite, wait } from './browser.mjs'

export async function run(group = 'setup', port = 4821) {
  const server = await startServer(port, { ABANDON_MS: '4000' }), browser = await launch(), t = suite(group)
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 820 }, permissions: ['clipboard-read', 'clipboard-write'] })
  const page = await ctx.newPage(); t.use(page); page.setDefaultTimeout(8000); page.on('crash', () => t.problems.push('THE PAGE CRASHED'))
  const btn = (name, exact = true) => page.getByRole('button', { name, exact })
  const state = () => page.evaluate(() => { const s = window.__recorder.state; return { phase: s.phase, kept: window.__recorder.kept(), prefs: s.prefs, w: s.width, h: s.height, pip: !!s.pip, captured: s.captured, blurs: s.blurs.length, full: s.cameraFull, camera: s.camera, mic: s.mic } })
  const phase = p => page.waitForFunction(p => window.__recorder.state.phase === p, p, { timeout: 15000 })
  const probe = id => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=codec_name,codec_type,width,height,nb_read_frames:format=duration', '-of', 'json', path.join(server.dir, 'videos', id, 'original.mp4')]).toString())
  /** Frames in each second of the file. */
  const rate = id => { const t = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', path.join(server.dir, 'videos', id, 'original.mp4')]).toString().trim().split(/\r?\n/).map(parseFloat), out = []; for (const x of t) out[Math.floor(x)] = (out[Math.floor(x)] ?? 0) + 1; return out.map(x => x ?? 0).join(' ') }
  const list = () => page.evaluate(() => fetch('/api/videos').then(r => r.json()))
  const finish = async () => {
    const [req] = await Promise.all([page.waitForRequest(r => r.url().endsWith('/finish')), btn('Finish recording').click()]), sent = req.postDataJSON(), kept = sent.duration - sent.cuts.reduce((n, c) => n + c.end - c.start, 0)
    await page.waitForURL('**/share/**', { timeout: 20000 })
    const id = page.url().match(/share\/([0-9a-f]+)/)[1]
    await until(() => page.evaluate(id => fetch(`/api/videos/${id}`).then(r => r.json()).then(v => v.status === 'ready' && v), id), 20000, 'video to be ready')
    const p = probe(id), v = p.streams.find(s => s.codec_type === 'video')
    return { id, kept, clock: sent.duration, length: +p.format.duration, video: v, audio: p.streams.find(s => s.codec_type === 'audio'), fps: v.nb_read_frames / p.format.duration }
  }
  let first
  try {
    if (group === 'setup') {
      await t.step('first visit offers to set up an account', async () => { await page.goto(server.url); await page.getByText('Show it once. Send the link.').waitFor(); await wait(300); await t.shot('01-welcome') })
      await t.step('sign up opens an empty library', async () => { await signUp(page, server.url); await page.getByText('Record your first video').waitFor(); await t.shot('02-library-empty') })
      await t.step('Record a video opens the studio with camera and mic on', async () => {
        await btn('Record a video').click(); await page.waitForURL('**/record')
        await page.getByRole('button', { name: 'Camera on' }).waitFor(); await page.getByRole('button', { name: 'Microphone on' }).waitFor(); await wait(700); await t.shot('03-studio')
      })
      await t.step('mic and camera pills turn off and on', async () => {
        await page.getByRole('button', { name: 'Microphone on' }).click(); await page.getByText('Your microphone is off').waitFor()
        await page.getByRole('button', { name: 'Camera on' }).click(); await page.getByRole('button', { name: 'Camera off' }).waitFor(); await t.shot('04-studio-off')
        await page.getByRole('button', { name: 'Microphone off' }).click(); await page.getByRole('button', { name: 'Camera off' }).click()
        await page.getByRole('button', { name: 'Camera on' }).waitFor(); await page.waitForFunction(() => window.__recorder.state.camera === 'on' && window.__recorder.state.mic === 'on', null, { timeout: 20000 })
      })
      await t.step('mic menu lists devices', async () => { await btn('Choose microphone').click(); await wait(150); await t.shot('05-mic-menu'); ok(await page.locator('.device .menu-list button').count() >= 1, 'no devices listed'); await page.keyboard.press('Escape'); ok(!await page.locator('.menu-list').count(), 'Escape left the menu open') })
      await t.step('source menu switches between screen, window and tab', async () => {
        for (const [from, to, key] of [['Full screen', 'Window', 'window'], ['Window', 'Browser tab', 'browser'], ['Browser tab', 'Full screen', 'monitor']]) {
          await btn('What part of the screen').click(); ok(from, ''); await page.locator('.line .menu-list button', { hasText: to }).click(); ok((await state()).prefs.surface === key, `surface did not become ${key}`)
        }
      })
      await t.step('settings panel', async () => { await btn('Recording settings').click(); await page.getByRole('radio', { name: '720p' }).click(); await page.getByText('Keyboard shortcuts').click(); await wait(200); await t.shot('06-studio-settings'); ok((await state()).prefs.quality === 720, 'quality not saved'); await page.getByRole('radio', { name: '1080p' }).click(); await btn('Back').click() })
      await t.step('effects panel', async () => { await btn('Effects').click(); await wait(700); await t.shot('07-studio-effects'); await page.locator('.filters button').nth(1).click(); ok((await state()).prefs.filter !== 'none', 'filter not applied'); await page.locator('.filters button').first().click(); await page.getByRole('radio', { name: 'Large' }).first().click(); await page.getByRole('radio', { name: 'Medium' }).first().click(); await btn('Back').click() })
      await t.step('speaker notes', async () => { await btn('Notes').click(); await page.getByLabel('Speaker notes').fill('Open with the problem.\nShow the fix.\nAsk for feedback by Friday.'); await t.shot('08-studio-notes'); await btn('Back').click() })
    } else {
      await signUp(page, server.url); await page.goto(server.url + '/record'); await page.waitForFunction(() => window.__recorder?.state.camera === 'on' && window.__recorder.state.mic === 'on', null, { timeout: 20000 })
    }
    if (group === 'modes' || group === 'trouble') await page.evaluate(() => window.__recorder.setPrefs({ quality: 720 }))
    if (group === 'recording') {
      await page.evaluate(() => window.__recorder.setPrefs({ notes: 'Open with the problem.\nShow the fix.\nAsk for feedback by Friday.' }))
      await t.step('start: countdown, then recording', async () => {
        await btn('Start recording').click(); await phase('countdown'); await wait(350); await t.shot('09-countdown'); await phase('recording')
        await wait(2500); const s = await state(); ok(s.kept > 1, `timer at ${s.kept}`); ok(s.captured, 'no screen captured'); await t.shot('10-recording')
      })
      await t.step('floating controls open and show', async () => {
        ok((await state()).pip, 'floating window did not open')
        const pip = ctx.pages().find(p => p !== page); if (pip) { await pip.setViewportSize({ width: 300, height: 470 }); await pip.waitForSelector('.float'); if (process.env.SHOTS) await pip.screenshot({ path: path.join(process.env.SHOTS, '11-floating.png') }) } else console.log('       (floating window is not reachable from the test tool, so no picture of it)')
      })
      await t.step('pause stops the clock, resume continues it', async () => {
        await btn('Pause').click(); await phase('paused'); const a = (await state()).kept; await wait(900); const b = (await state()).kept; near(a, b, 0.05, 'clock while paused')
        await btn('Resume').click(); await phase('recording'); await wait(600); ok((await state()).kept > b + 0.3, 'clock did not continue')
      })
      await t.step('bubble drags to another corner', async () => {
        if (await btn('Show preview anyway').count()) await btn('Show preview anyway').click()
        const h = page.locator('.bubble-handle'), r = await h.boundingBox(), f = await page.locator('.frame').boundingBox()
        await page.mouse.move(r.x + r.width / 2, r.y + r.height / 2); await wait(150); await t.shot('12-bubble-tools')
        await page.mouse.down(); await page.mouse.move(f.x + f.width * 0.6, f.y + f.height * 0.3, { steps: 6 }); await page.mouse.move(f.x + f.width * 0.93, f.y + f.height * 0.1, { steps: 6 }); await page.mouse.up()
        const { bubble } = (await state()).prefs; ok(bubble.x === 1 && bubble.y === 0, `bubble at ${JSON.stringify(bubble)}`)
      })
      await t.step('draw, blur and confetti', async () => {
        const f = await page.locator('.frame').boundingBox()
        await btn('Draw').click(); await page.mouse.move(f.x + 100, f.y + 100); await page.mouse.down(); await page.mouse.move(f.x + 300, f.y + 220, { steps: 15 }); await page.mouse.up()
        await btn('Blur an area').click(); await page.mouse.move(f.x + 80, f.y + 260); await page.mouse.down(); await page.mouse.move(f.x + 260, f.y + 360, { steps: 5 }); await page.mouse.up()
        ok((await state()).blurs === 1, 'blur box not added'); await btn('Confetti').click(); await wait(400); await t.shot('13-draw-blur')
        await btn('Remove blur').click(); ok((await state()).blurs === 0, 'blur box not removed'); await btn('Blur an area').click()
      })
      await t.step('rewind to an earlier point and carry on', async () => {
        const before = (await state()).kept
        await btn('Rewind and redo').click(); await phase('rewind'); await page.waitForSelector('.modal video'); await wait(700); await t.shot('14-rewind')
        const vid = await page.evaluate(() => { const v = document.querySelector('.modal video'); return { r: v.readyState, w: v.videoWidth, e: v.error?.message } }); const px = await page.evaluate(() => { const c = document.createElement('canvas').getContext('2d'); c.drawImage(document.querySelector('.modal video'), 0, 0, 9, 9); return c.getImageData(4, 4, 1, 1).data[3] }); ok(vid.w > 0 && px > 0, `the rewind preview is blank: ${JSON.stringify(vid)}`)
        const slide = page.locator('.rewind-track input'); await slide.focus(); await slide.evaluate(e => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(e, '2'); e.dispatchEvent(new Event('input', { bubbles: true })) })
        await page.locator('.modal footer button').last().click(); await phase('recording'); const after = (await state()).kept
        ok(after < before - 0.5 && after >= 1.8, `clock went from ${before} to ${after}`); await wait(1000)
      })
      await t.step('finish: share page opens with the link copied', async () => {
        first = await finish(); await wait(900)
        ok((await page.evaluate(() => navigator.clipboard.readText())).endsWith(`/share/${first.id}`), 'link is not on the clipboard'); await page.getByText('Your video is ready to share.').waitFor(); await t.shot('15-share-new')
      })
      await t.step('the saved file is right: size, length, frame rate, sound', async () => {
        const f = first; console.log(`       ${f.video.width}x${f.video.height} ${f.video.codec_name}, ${f.length.toFixed(2)} s in the file, ${f.clock.toFixed(2)} s on the clock, ${f.kept.toFixed(2)} s kept, ${f.fps.toFixed(1)} fps, audio ${f.audio?.codec_name}\n       frames in each second: ${rate(f.id)}`)
        ok(f.video.height === 1080, 'not 1080 tall'); ok(f.fps > 20, `only ${f.fps.toFixed(1)} frames per second`); ok(f.audio, 'no sound track')
        const v = await page.evaluate(id => fetch(`/api/videos/${id}`).then(r => r.json()), f.id); near(v.duration, f.kept, 0.12, 'length after the rewind'); near(f.length, f.clock, 0.25, 'recorder clock against the file')
      })
      await t.step('it plays', async () => {
        await page.locator('.big-play').click(); await wait(1500); const v = await page.evaluate(() => { const v = document.querySelector('.player video'); return { t: v.currentTime, err: v.error?.message, w: v.videoWidth } })
        ok(v.t > 0.8 && v.w === 1920, JSON.stringify(v)); await t.shot('16-share-playing')
      })
    }
    if (group === 'modes') {
      await t.step('start over, then delete, leaves nothing behind', async () => {
        await page.goto(server.url + '/record'); await page.waitForFunction(() => window.__recorder?.state.camera === 'on')
        await btn('Start recording').click(); await phase('recording'); await wait(1200)
        await btn('Start over').click(); await page.getByRole('dialog').getByText('Start over?').waitFor(); await wait(200); await t.shot('17-confirm-restart'); await page.getByRole('dialog').getByRole('button', { name: 'Start over' }).click()
        await phase('recording'); ok((await state()).kept < 1, 'clock did not reset'); await wait(600)
        await btn('Delete recording').click(); await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click(); await phase('setup')
        await until(async () => (await list()).length === 0, 4000, 'both discarded takes to leave the library')
      })
      await t.step('keyboard shortcuts start, pause and finish', async () => {
        await page.waitForFunction(() => window.__recorder.state.camera === 'on'); await page.keyboard.press('Alt+Shift+L'); await phase('recording'); await wait(800)
        await page.keyboard.press('Alt+Shift+S'); await phase('paused'); await page.keyboard.press('Alt+Shift+S'); await phase('recording'); await wait(800); await page.keyboard.press('Alt+Shift+L'); await page.waitForURL('**/share/**')
      })
      await t.step('camera-only recording', async () => {
        await page.goto(server.url + '/record'); await page.getByRole('radio', { name: 'Camera', exact: true }).click(); await page.waitForFunction(() => window.__recorder.state.camera === 'on'); await wait(500); await t.shot('18-camera-only')
        await btn('Start recording').click(); await phase('recording'); await wait(2000); const f = await finish(); ok(f.video.nb_read_frames > 40 && f.audio, JSON.stringify(f))
      })
      await t.step('backdrop recording needs no screen share', async () => {
        await page.goto(server.url + '/record'); await page.getByRole('radio', { name: 'Screen + camera' }).click(); await btn('Backdrop').click(); await page.getByLabel('Title').fill('Q1 kickoff'); await page.locator('.panel textarea').fill('• What we shipped\n• What is next'); await page.waitForFunction(() => window.__recorder.state.camera === 'on'); await wait(500); await t.shot('19-backdrop')
        await btn('Back').click(); await btn('Start recording').click(); await phase('recording'); await wait(1500); await finish()
      })
    }
    if (group === 'trouble') {
      await t.step('losing the connection mid-recording loses nothing', async () => {
        await page.goto(server.url + '/record'); await btn('What part of the screen').click(); await page.locator('.line .menu-list button', { hasText: 'Full screen' }).click(); await page.waitForFunction(() => window.__recorder.state.camera === 'on')
        await btn('Start recording').click(); await phase('recording'); await wait(1200); await ctx.setOffline(true); await wait(3500); await t.shot('20-offline'); await ctx.setOffline(false); await wait(800)
        const f = await finish(); near(f.length, f.clock, 0.25, 'length'); ok(f.fps > 20, `${f.fps} fps`)
      })
      await t.step('closing the tab mid-recording still saves the video', async () => {
        const p2 = await ctx.newPage(), n = (await list()).length; await p2.goto(server.url + '/record'); await p2.waitForFunction(() => window.__recorder?.state.camera === 'on'); await p2.getByRole('button', { name: 'Start recording' }).click()
        await p2.waitForFunction(() => window.__recorder.state.phase === 'recording'); await wait(3000); await p2.close({ runBeforeUnload: false })
        const v = await until(async () => { const l = await list(); return l.length === n + 1 && l[0].status === 'ready' && l[0] }, 25000, 'the closed recording to be saved'); ok(v.duration > 1.5, `only ${v.duration} s saved`)
      })
      await t.step('library shows the recordings', async () => { await page.goto(server.url + '/library'); await page.waitForSelector('.card img'); await wait(800); await t.shot('21-library') })
    }
  } finally { await browser.close(); await server.stop() }
  return t
}
// Recordings run one after another: two browsers recording at once would measure the graphics chip, not the app.
export const LANES = [['recording', 'modes', 'trouble'], ['setup']]
if (process.argv[1] === import.meta.filename) await report(process.argv[2] ? process.argv[2].split(',').map((g, i) => run(g, 4821 + i)) : LANES.map(async (lane, i) => { const out = []; for (const g of lane) out.push(await run(g, 4821 + i)); return out }))
