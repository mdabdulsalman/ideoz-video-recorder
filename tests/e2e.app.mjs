// Everything after the recording: the video page, privacy, the editor, the library, the team, small screens and dark mode.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { sampleWebm, startServer, until } from './server.ts'
import { launch, near, ok, PASSWORD, report, signUp, suite, wait } from './browser.mjs'

const LINES = [[0, 2.4, 'Hi, this is the new checkout.'], [2.4, 3, 'It is shorter now.'], [5, 6.6, 'We removed two steps.'], [6.6, 8, 'Tell me what you think.']].map(([start, end, text]) => ({ start, end, text }))
export async function run(group, port) {
  const server = await startServer(port), browser = await launch(['--force-prefers-reduced-motion']), t = suite(group), view = { width: 1360, height: 820 }
  const ctx = await browser.newContext({ viewport: view, permissions: ['clipboard-read', 'clipboard-write'], acceptDownloads: true }), page = await ctx.newPage(); t.use(page); page.setDefaultTimeout(7000)
  const file = path.join(server.dir, 'clip.webm'); sampleWebm(file)
  const btn = (name, exact = true, p = page) => p.getByRole('button', { name, exact }), dlg = (p = page) => p.locator('dialog[open]')
  const get = (id, p = page) => p.evaluate(id => fetch(`/api/videos/${id}`).then(async r => ({ http: r.status, ...await r.json() })), id)
  const ready = id => until(async () => { const v = await get(id); if (v.status === 'failed') throw new Error(v.error); return v.status === 'ready' && v.hasSprite && v }, 25000, 'the video to be ready')
  const seed = async name => { const r = await page.request.post(`${server.url}/api/upload?name=${encodeURIComponent(name)}.webm`, { data: fs.readFileSync(file), headers: { 'content-type': 'application/octet-stream' } }), { id } = await r.json(); await ready(id); return id }
  const script = id => { const db = new DatabaseSync(path.join(server.dir, 'ideoz.db')); db.prepare("INSERT INTO transcripts (video_id,status,segments) VALUES (?,'ready',?) ON CONFLICT(video_id) DO UPDATE SET status='ready', segments=excluded.segments").run(id, JSON.stringify(LINES)); db.close() }
  const visitor = async (opts = {}) => { const c = await browser.newContext({ viewport: view, ...opts }), p = await c.newPage(); p.setDefaultTimeout(7000); p.on('pageerror', e => t.problems.push(`visitor page error: ${e.message}`)); return p }
  const toast = text => page.getByText(text).first().waitFor(), at = () => page.evaluate(() => document.querySelector('.player video').currentTime)
  const menu = async (label, item) => { await btn(label).click(); await page.getByRole('menuitem', { name: item, exact: true }).click() }
  let id
  try {
    await signUp(page, server.url)
    if (group === 'watch') {
      id = await seed('Checkout walkthrough'); script(id)
      await t.step('video page opens and plays', async () => { await page.goto(`${server.url}/share/${id}`); await page.locator('.big-play').click(); await page.waitForFunction(() => document.querySelector('.player video').currentTime > 0.6); await t.shot('30-watch-playing') })
      await t.step('player keys: K, arrows, comma, dot, volume', async () => {
        await page.keyboard.press('k'); await page.waitForFunction(() => document.querySelector('.player video').paused)
        const a = await at(); await page.keyboard.press('ArrowRight'); await wait(150); near(await at(), a + 6, 0.2, 'right arrow'); await page.keyboard.press('j'); await wait(150); near(await at(), a, 0.2, 'J'); await page.keyboard.press('.'); await wait(150); near(await at(), a + 1, 0.2, 'dot'); await page.keyboard.press(','); await wait(150); near(await at(), a, 0.2, 'comma')
        await page.keyboard.press('ArrowDown'); near(await page.evaluate(() => document.querySelector('.player video').volume), 0.9, 0.01, 'volume')
      })
      await t.step('speed is applied and remembered', async () => { await page.getByLabel('Playback speed').selectOption('1.5'); ok(await page.evaluate(() => document.querySelector('.player video').playbackRate) === 1.5, 'speed'); await page.reload(); await page.waitForSelector('.player video'); await wait(400); ok(await page.evaluate(() => document.querySelector('.player video').playbackRate) === 1.5, 'speed after reload'); await page.getByLabel('Playback speed').selectOption('1') })
      await t.step('title, description, tag and chapter are saved', async () => {
        await page.locator('h1 button').click(); await page.getByLabel('Title').fill('New checkout, step by step'); await page.keyboard.press('Enter'); await page.getByRole('heading', { name: 'New checkout, step by step' }).waitFor()
        await btn('Add a description').click(); await page.getByLabel('Description').fill('Notes: https://example.com/spec'); await btn('Save').click(); await page.getByRole('link', { name: 'https://example.com/spec' }).waitFor()
        await btn('Add a tag').click(); await page.getByLabel('New tag').fill('design'); await page.keyboard.press('Enter'); await page.getByText('#design').waitFor(); await page.keyboard.press('Escape')
        await page.keyboard.press('Home'); await page.locator('.player video').evaluate(v => { v.currentTime = 5 }); await wait(300); await btn('Add a chapter at', false).click(); await page.getByLabel('Chapter title').fill('What changed'); await page.keyboard.press('Enter'); await page.locator('.chapters li').getByText('What changed').waitFor()
        const v = await get(id); ok(v.title.startsWith('New checkout') && v.tags[0] === 'design' && v.chapters[0].t === 5, JSON.stringify([v.title, v.tags, v.chapters]))
      })
      await t.step('reactions and comments, replies, edits and deletes', async () => {
        await page.locator('.react-bar button').first().click(); await page.locator('.tally-row').waitFor()
        await page.getByLabel('Comment', { exact: true }).fill('Can we keep the old address form?'); await btn('Send').click(); await page.locator('.comment').getByText('Can we keep').waitFor()
        await page.locator('.comment').getByText('Reply').click(); await page.getByLabel('Reply', { exact: true }).fill('Yes, for guests.'); await page.keyboard.press('Enter'); await page.getByText('Yes, for guests.').waitFor()
        await page.locator('.comment').nth(1).getByText('Edit').click(); await page.getByLabel('Edit comment').fill('Yes, for guest checkout.'); await btn('Save').click(); await page.getByText('Yes, for guest checkout.').waitFor()
        await t.shot('31-watch-activity'); await page.locator('.comment').nth(1).getByText('Delete').click(); await page.getByText('Yes, for guest checkout.').waitFor({ state: 'detached' })
      })
      await t.step('transcript: search, jump, correct, captions', async () => {
        await page.getByRole('tab', { name: 'Transcript' }).click(); await page.getByText('We removed two steps.').click(); await page.waitForFunction(() => document.querySelector('.player video').currentTime >= 5); await page.keyboard.press('k')
        await btn('Correct this line').first().click(); await page.locator('.script textarea').fill('Hi, this is our new checkout.'); await page.locator('.script').getByRole('button', { name: 'Save' }).click(); await page.getByText('Hi, this is our new checkout.').waitFor()
        await page.getByLabel('Search transcript').fill('two steps'); ok(await page.locator('.script li').count() === 1, 'search'); await page.getByLabel('Search transcript').fill('')
        await btn('Captions (C)').click(); await page.locator('.player video').evaluate(v => { v.currentTime = 5.5 }); await page.locator('.caption').waitFor(); await t.shot('32-watch-transcript'); await btn('Captions (C)').click()
        ok((await (await page.request.get(`${server.url}/api/videos/${id}/captions.srt`)).text()).includes('00:00:05,000 -->'), 'captions file')
      })
      await t.step('video settings, a button over the video, and a new thumbnail', async () => {
        await page.getByRole('tab', { name: 'Settings' }).click(); await page.getByLabel('Text', { exact: true }).fill('Book a call'); await page.getByLabel('Link', { exact: true }).fill('example.com/call'); await btn('Save button').click(); await toast('Button saved')
        await btn('Use the current frame').click(); await toast('Thumbnail updated'); await page.locator('.side-body').evaluate(e => e.scrollTo(0, 0)); await wait(200); await t.shot('33-watch-settings')
        await page.getByRole('switch', { name: 'Downloads' }).click(); await until(async () => !(await get(id)).settings.downloads, 4000, 'downloads off'); await page.getByRole('switch', { name: 'Downloads' }).click()
      })
      await t.step('a visitor without an account can watch, react and comment', async () => {
        const p = await visitor(); await p.goto(`${server.url}/share/${id}?t=1`); await p.locator('.player video').waitFor(); await p.getByText('Book a call').waitFor()
        await p.getByLabel('Your name').fill('Omar'); await p.getByLabel('Comment', { exact: true }).fill('Looks great'); await btn('Send', true, p).click(); await p.locator('.comment').getByText('Looks great').waitFor()
        await p.waitForFunction(() => document.querySelector('.player video').ended, null, { timeout: 12000 }); await wait(500); ok(!await p.getByRole('tab', { name: 'Insights' }).count(), 'visitors must not see insights'); await p.context().close()
      })
      await t.step('insights show the view, a notification arrives', async () => {
        await page.reload(); await page.getByRole('tab', { name: 'Insights' }).click(); await page.getByText('Who watched').waitFor(); await page.locator('.viewers').getByText('Omar').waitFor(); await wait(300); await t.shot('34-watch-insights'); ok((await get(id)).views === 1, `views ${(await get(id)).views}`)
        await page.goto(`${server.url}/notifications`); await page.locator('.notes li').first().waitFor(); await wait(300); await t.shot('35-notifications'); ok(await page.locator('.notes li').count() >= 2, 'expected a comment and a view')
      })
      await t.step('theatre mode, download and duplicate', async () => {
        await page.goto(`${server.url}/share/${id}`); await btn('Theatre mode').click(); await page.locator('.watch.theater').waitFor(); await wait(300); ok((await page.locator('.player').boundingBox()).width > 1100, 'theatre mode is not wider'); await t.shot('36-watch-theatre')
        const [d] = await Promise.all([page.waitForEvent('download'), menu('More options', 'Download')]); ok(d.suggestedFilename().endsWith('.mp4'), d.suggestedFilename()); ok(fs.statSync(await d.path()).size > 10000, 'empty download')
        await menu('More options', 'Duplicate'); await page.waitForURL(u => u.pathname.startsWith('/share/') && !u.pathname.includes(id))
      })
    }
    if (group === 'privacy') {
      id = await seed('Quarterly plan'); const url = `${server.url}/share/${id}`, secret = 'open-sesame-9'
      await t.step('share dialog copies a link that starts at a time', async () => {
        await page.goto(url); await page.locator('.player video').evaluate(v => { v.currentTime = 4 }); await wait(300); await btn('Share').click(); await page.getByText('Start at 0:04').click(); await wait(200); await t.shot('40-share-dialog'); await dlg().getByRole('button', { name: 'Copy link' }).click(); await dlg().getByText('Copied').waitFor()
        ok((await page.evaluate(() => navigator.clipboard.readText())) === `${url}?t=4`, 'clipboard')
      })
      await t.step('embed code plays in another page', async () => {
        await page.getByRole('radio', { name: 'Embed' }).click(); const code = await page.getByLabel('Embed code').inputValue(); await t.shot('41-share-embed'); const p = await visitor(); await p.goto(server.url + '/robots.txt').catch(() => {}); await p.setContent(`<body style="margin:30px;width:800px">${code}</body>`)
        const f = p.frameLocator('iframe'); await f.locator('.big-play').click(); await wait(1200); ok(await f.locator('video').evaluate(v => v.currentTime) > 0.4, 'embed did not play'); if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, '42-embed.png') }); await p.context().close(); await btn('Close').click()
      })
      await t.step('password: asked, refused when wrong, opens when right', async () => {
        await btn('Share').click(); await dlg().locator('.pw-row').getByRole('button', { name: 'Add' }).click(); await page.getByLabel('New password').fill(secret); await dlg().getByRole('button', { name: 'Save' }).click(); await toast('Password saved'); await btn('Close').click()
        const p = await visitor(); await p.goto(url); await p.getByText('This video has a password').waitFor(); if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, '43-gate-password.png') })
        await p.getByLabel('Password').fill('not-it-at-all'); await btn('Watch video', true, p).click(); await p.locator('.form-error').waitFor(); ok((await p.request.get(`${server.url}/media/${id}/video.mp4`)).status() !== 200, 'the file must be locked too')
        await p.getByLabel('Password').fill(secret); await btn('Watch video', true, p).click(); await p.locator('.player video').waitFor(); await p.context().close()
        await btn('Share').click(); await dlg().getByRole('button', { name: 'Remove', exact: true }).click(); await toast('Password removed'); await btn('Close').click()
      })
      await t.step('only people you add, then workspace only', async () => {
        await btn('Share').click(); await dlg().getByRole('radio', { name: /Only people you add/ }).click(); await page.getByLabel('Email to add').fill('guest@example.test'); await dlg().getByRole('button', { name: 'Add', exact: true }).first().click(); await dlg().getByText('guest@example.test').waitFor(); await t.shot('44-share-restricted')
        const p = await visitor(); await p.goto(url); await p.getByRole('heading', { name: 'Sign in to watch' }).waitFor(); await dlg().getByRole('radio', { name: /Workspace members/ }).click(); await wait(300); await p.reload(); await p.getByRole('heading', { name: 'Sign in to watch' }).waitFor()
        await dlg().getByRole('radio', { name: /Anyone with the link/ }).click(); await wait(300); await p.reload(); await p.locator('.player video').waitFor(); await p.context().close(); await btn('Close').click()
      })
      await t.step('asking viewers for their email', async () => {
        await page.getByRole('tab', { name: 'Settings' }).click(); await page.getByLabel('Ask viewers for their email').selectOption('ask'); await until(async () => (await get(id)).settings.emailGate === 'ask', 4000, 'ask')
        let p = await visitor(); await p.goto(url); await p.getByText('Who is watching?').waitFor(); await btn('Skip', true, p).click(); await p.locator('.player video').waitFor(); await p.context().close()
        await page.getByLabel('Ask viewers for their email').selectOption('require'); await until(async () => (await get(id)).settings.emailGate === 'require', 4000, 'require')
        p = await visitor(); await p.goto(url); await p.getByText('Enter your email to watch').waitFor(); await p.getByLabel('Email').fill('viewer@example.test'); await btn('Watch video', true, p).click(); await p.locator('.player video').waitFor(); await p.context().close(); await page.getByLabel('Ask viewers for their email').selectOption('none')
      })
      await t.step('a wrong link says so', async () => { const p = await visitor(); await p.goto(`${server.url}/share/${'0'.repeat(32)}`); await p.getByText('Video not found').waitFor(); await p.context().close() })
      await t.step('phone size: watch page, share dialog, library', async () => {
        const c = await browser.newContext({ viewport: { width: 390, height: 844 }, storageState: await ctx.storageState(), hasTouch: true, isMobile: true, deviceScaleFactor: 2 }), p = await c.newPage(), snap = async n => { await wait(400); const w = await p.evaluate(() => document.documentElement.scrollWidth); ok(w <= 391, `${n} is ${w} wide`); if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, `${n}.png`) }) }
        p.setDefaultTimeout(7000); await p.goto(url); await p.locator('.player video').waitFor(); await snap('45-phone-watch'); await btn('Share', true, p).click(); await dlg(p).waitFor(); await snap('46-phone-share'); await p.goto(`${server.url}/library`); await p.locator('.card img').waitFor(); await snap('47-phone-library'); await btn('Menu', true, p).click(); await snap('48-phone-menu')
        await p.goto(`${server.url}/settings`); await p.getByRole('heading', { name: 'Settings' }).waitFor(); await snap('49-phone-settings'); await p.goto(`${server.url}/record`); await wait(500); await snap('49b-phone-record'); await c.close()
      })
    }
    if (group === 'editor') {
      id = await seed('Checkout walkthrough'); const other = await seed('Intro'); script(id)
      const total = async () => { const [m, s] = (await page.locator('.editor-tools .time em').innerText()).replace('/', '').trim().split(':'); return +m * 60 + +s }, track = async (a, b) => { const r = await page.locator('.track').boundingBox(), n = await total(), x = s => r.x + 16 + (r.width - 32) * s / n; await page.mouse.move(x(a), r.y + 60); await page.mouse.down(); await page.mouse.move(x((a + b) / 2), r.y + 60, { steps: 4 }); await page.mouse.move(x(b), r.y + 60, { steps: 4 }); await page.mouse.up() }
      await t.step('editor opens with a waveform and plays', async () => { await page.goto(`${server.url}/edit/${id}`); await page.locator('.clip svg path[d^="M"]').waitFor(); near(await total(), 8, 0.1, 'length'); await btn('Play').click(); await wait(900); await btn('Pause').click(); ok(await page.locator('.editor-frame video').first().evaluate(v => v.currentTime) > 0.4, 'did not play'); await t.shot('50-editor') })
      await t.step('drag to select, remove, undo, redo', async () => { await track(1, 2); await page.locator('.selection').waitFor(); await t.shot('51-editor-selection'); await btn('Remove').click(); near(await total(), 7, 0.12, 'after remove'); await btn('Undo (Ctrl+Z)').click(); near(await total(), 8, 0.1, 'undo'); await page.keyboard.press('Control+y'); near(await total(), 7, 0.12, 'redo') })
      await t.step('the scissors mark brings a cut back', async () => { await page.locator('.cut').click(); near(await total(), 8, 0.1, 'restored') })
      await t.step('split and trim a clip by its end', async () => {
        const r = await page.locator('.track').boundingBox(); await page.mouse.click(r.x + 16 + (r.width - 32) / 2, r.y + 60); await page.keyboard.press('s'); ok(await page.locator('.clip').count() === 2, 'split')
        const g = await page.locator('.grip.end').last().boundingBox(); await page.mouse.move(g.x + g.width / 2, g.y + 20); await page.mouse.down(); await page.mouse.move(g.x - (r.width - 32) / 8, g.y + 20, { steps: 6 }); await page.mouse.up(); near(await total(), 7, 0.15, 'trimmed')
        await btn('Undo (Ctrl+Z)').click(); await btn('Undo (Ctrl+Z)').click()
      })
      await t.step('remove silences finds the two second gap', async () => { await btn('Remove silences').click(); await page.getByText(/seconds of silence/).waitFor(); const n = await total(); ok(n < 6.8 && n > 5.8, `length ${n}`); await t.shot('52-editor-silences'); await btn('Undo (Ctrl+Z)').click() })
      await t.step('cut a sentence from the transcript', async () => { await page.locator('.script-side').getByText('We removed two steps.').click(); await btn('Cut 1 line').click(); near(await total(), 6.4, 0.1, 'after cutting a line'); await btn('Bring back').click(); near(await total(), 8, 0.1, 'brought back') })
      await t.step('add another video at the end', async () => { await btn('Add video').click(); await dlg().getByRole('radio', { name: 'At the end' }).click(); await dlg().getByRole('button', { name: /Intro/ }).waitFor(); await wait(200); await t.shot('53-editor-insert'); await dlg().getByRole('button', { name: /Intro/ }).click(); await page.locator('.clip.guest').waitFor(); near(await total(), 16, 0.2, 'after adding'); await page.locator('.clip.guest svg path[vector-effect]').waitFor(); await page.waitForFunction(() => [...document.querySelectorAll('.editor-frame video')].find(v => !v.hidden).readyState >= 2); await wait(200); await t.shot('54-editor-stitched') })
      await t.step('leaving with unsaved edits asks first', async () => { await page.locator('.back').click(); await page.getByText('Leave without saving?').waitFor(); await dlg().getByRole('button', { name: 'Cancel' }).click() })
      await t.step('saving makes the new video', async () => { await track(9, 12); await btn('Remove').click(); await btn('Save changes').click(); await page.waitForURL('**/share/**'); const v = await until(async () => { const v = await get(id); return v.status === 'ready' && v.version > 1 && v }, 25000, 'the edit'); near(v.duration, 13, 0.25, 'saved length'); await page.locator('.player video').waitFor() })
      await t.step('revert brings the original back', async () => { await page.goto(`${server.url}/edit/${id}`); await btn('Revert to original').click(); await dlg().getByRole('button', { name: 'Revert' }).click(); await page.waitForURL('**/share/**'); const v = await until(async () => { const v = await get(id); return v.status === 'ready' && !v.edited && v }, 25000, 'the original'); near(v.duration, 8, 0.15, 'original length') })
    }
    if (group === 'library') {
      await t.step('upload from the library', async () => {
        await btn('More ways to add a video').first().click(); const [c] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('menuitem', { name: 'Upload a video' }).click()]); await c.setFiles(file); await page.waitForURL('**/share/**'); id = page.url().match(/share\/([0-9a-f]+)/)[1]; await ready(id)
      })
      const b = await seed('Sprint review'), c = await seed('Onboarding tour')
      await t.step('rename, sort and search', async () => {
        await page.goto(`${server.url}/library`); await menu('Options for clip', 'Rename'); await page.getByLabel('Title').fill('Bug on the pricing page'); await dlg().getByRole('button', { name: 'Save' }).click(); await page.locator('.card .title', { hasText: 'Bug on the pricing page' }).waitFor(); await wait(400); await t.shot('60-library')
        await page.getByLabel('Sort by').selectOption('title'); await page.waitForFunction(() => document.querySelector('.card .title').textContent.startsWith('Bug')); await page.keyboard.press('/'); await page.keyboard.type('sprint'); await page.keyboard.press('Enter'); await page.waitForURL('**/search?q=sprint'); await page.waitForFunction(() => document.querySelectorAll('.card').length === 1)
      })
      await t.step('folders: create, move into, rename, delete keeps videos', async () => {
        await page.goto(`${server.url}/library`); await btn('New folder').click(); await page.getByLabel('Name').fill('Design'); await dlg().getByRole('button', { name: 'Create' }).click(); await page.locator('.folders').getByText('Design').waitFor()
        await menu('Options for Sprint review', 'Move to folder'); await dlg().getByRole('button', { name: 'Design' }).click(); await toast('Moved to Design'); await page.locator('.folders a').click(); await page.locator('.card .title', { hasText: 'Sprint review' }).waitFor(); await wait(300); await t.shot('61-folder')
        await menu('Folder options', 'Rename folder'); await page.getByLabel('Name', { exact: true }).fill('Reviews'); await dlg().getByRole('button', { name: 'Save' }).click(); await page.getByRole('heading', { name: 'Reviews' }).waitFor(); await menu('Folder options', 'Delete folder'); await dlg().getByRole('button', { name: 'Delete folder' }).click(); await page.waitForURL('**/library'); await page.waitForFunction(() => document.querySelectorAll('.card').length === 3)
      })
      await t.step('archive, undo, archive two at once, restore, delete for good', async () => {
        await menu('Options for Sprint review', 'Archive'); await toast('Video archived'); await btn('Undo').click(); await page.waitForFunction(() => document.querySelectorAll('.card').length === 3)
        for (const n of ['Sprint review', 'Onboarding tour']) await page.getByLabel(`Select ${n}`).check({ force: true }); await page.getByText('2 videos selected').waitFor(); await t.shot('62-library-selected'); await page.locator('.bulk').getByRole('button', { name: 'Archive' }).click(); await page.waitForFunction(() => document.querySelectorAll('.card').length === 1)
        await page.goto(`${server.url}/archive`); await menu('Options for Sprint review', 'Restore'); await toast('Video restored'); await menu('Options for Onboarding tour', 'Delete for good'); await dlg().waitFor(); await t.shot('63-delete-confirm'); await dlg().getByRole('button', { name: 'Delete for good' }).click(); await page.getByText('Archive is empty').waitFor()
        ok((await get(c)).http === 404 && !fs.existsSync(path.join(server.dir, 'videos', c)), 'files should be gone'); ok((await get(b)).http === 200, 'the other one stays')
      })
      await t.step('watch later', async () => { await page.goto(`${server.url}/library`); await menu('Options for Sprint review', 'Watch later'); await toast('Added to Watch later'); await page.goto(`${server.url}/later`); await page.locator('.card').waitFor() })
      let link
      await t.step('settings: name, defaults, workspace, invite link', async () => {
        await page.goto(`${server.url}/settings`); await page.getByLabel('Name', { exact: true }).fill('Mira S.'); await page.locator('form', { has: page.getByLabel('Name', { exact: true }) }).getByRole('button', { name: 'Save' }).click(); await toast('Name saved'); await wait(200); await t.shot('64-settings', { fullPage: true })
        await page.getByLabel('Who can watch').selectOption('workspace'); await btn('Create an invite link').click(); link = await page.getByLabel('Invite link').inputValue(); ok(link.includes('/join/'), link); await page.getByText('Copy invite link').scrollIntoViewIfNeeded(); await wait(200); await t.shot('65-settings-team')
      })
      await t.step('a teammate joins with the link and sees shared videos', async () => {
        const n = await seed('For the team'), p = await visitor(); await p.goto(link); await p.getByLabel('Your name').fill('Jon Reed'); await p.getByLabel('Email').fill('jon@example.test'); await p.getByLabel('Password').fill(PASSWORD); if (process.env.SHOTS) await p.screenshot({ path: path.join(process.env.SHOTS, '66-join.png') }); await p.getByRole('button', { name: /Join|Create account/ }).click(); await p.waitForURL('**/library')
        await p.goto(`${server.url}/shared`); await p.locator('.card .title', { hasText: 'For the team' }).click(); await p.locator('.player video').waitFor(); ok(!await p.getByRole('link', { name: 'Edit' }).count(), 'teammates must not edit'); await p.goto(`${server.url}/edit/${n}`); await p.getByText('This video cannot be edited').waitFor(); await p.context().close()
      })
      await t.step('sign out and in again', async () => { await btn('Your account').click(); await page.getByRole('menuitem', { name: 'Sign out' }).click(); await page.getByLabel('Email').waitFor(); await t.shot('67-sign-in'); await page.getByLabel('Email').fill('mira@example.test'); await page.getByLabel('Password').fill(PASSWORD); await btn('Sign in').click(); await page.waitForURL('**/library') })
      await t.step('dark mode', async () => { await page.goto(`${server.url}/settings`); await page.getByRole('radio', { name: 'Dark' }).click(); await wait(300); await t.shot('70-dark-settings'); for (const [u, n] of [['library', '71-dark-library'], [`share/${id}`, '72-dark-watch'], [`edit/${id}`, '73-dark-editor']]) { await page.goto(`${server.url}/${u}`); await page.locator('.card img, .player video, .clip path').first().waitFor({ state: 'attached' }); await wait(500); await t.shot(n) } })
    }
  } catch (e) { await t.step('set up', () => { throw e }) } finally { await browser.close(); await server.stop() }
  return t
}
export const LANES = [['watch', 'editor'], ['privacy', 'library']]
if (process.argv[1] === import.meta.filename) await report(process.argv[2] ? process.argv[2].split(',').map((g, i) => run(g, 4841 + i + 4 * +(["editor", "library"].includes(g)))) : LANES.map(async (lane, i) => { const out = []; for (const g of lane) out.push(await run(g, 4841 + i)); return out }))
