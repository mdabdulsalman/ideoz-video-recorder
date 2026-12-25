// Shared helpers for the browser tests. Uses the Chrome already on this computer, with a simulated screen, camera and microphone.
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'

export const SHOTS = process.env.SHOTS // set to a folder to save a picture of every screen
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true })
export const PASSWORD = 'local-test-only-1'
export const launch = (extra = []) => chromium.launch({
  channel: process.env.BROWSER ?? 'chrome', headless: process.env.HEADED !== '1',
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required', '--no-proxy-server', ...(process.env.GPU === '0' ? ['--disable-gpu'] : []), ...extra],
})
export function suite(name) {
  const results = [], problems = []
  let page
  return {
    results, problems,
    use(p) {
      page = p
      p.on('pageerror', e => problems.push(`page error: ${e.message}`))
      p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|ERR_INTERNET_DISCONNECTED/.test(m.text())) problems.push(`console: ${m.text().slice(0, 300)}`) })
    },
    async step(what, fn) {
      const t = Date.now()
      try { await fn(); results.push([true, what]); console.log(`  ok   ${name}: ${what} (${((Date.now() - t) / 1000).toFixed(1)}s)`) } catch (e) {
        results.push([false, what]); console.log(`  FAIL ${name}: ${what}\n       ${String(e.message).split('\n').slice(0, 6).join('\n       ')}`)
        await page.screenshot({ path: path.join(SHOTS ?? 'tests', `FAILED-${name}-${results.length}.png`) }).catch(() => {})
      }
    },
    async shot(file, opts = {}) { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${file}.png`), ...opts }) },
  }
}
export const ok = (v, what) => { if (!v) throw new Error(what) }
export const near = (a, b, by, what) => ok(Math.abs(a - b) <= by, `${what}: expected about ${b}, got ${a}`)
export const wait = ms => new Promise(r => setTimeout(r, ms))
export async function signUp(page, url, name = 'Mira Stone') {
  await page.goto(url)
  await page.getByLabel('Your name').fill(name)
  await page.getByLabel('Email').fill(`${name.split(' ')[0].toLowerCase()}@example.test`)
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Create account' }).click()
  await page.waitForURL('**/library')
}
/** Groups are independent, so they run side by side. */
export async function report(runs) {
  const all = (await Promise.all(runs)).flat(), results = all.flatMap(t => t.results), problems = [...new Set(all.flatMap(t => t.problems))]
  if (problems.length) console.log('\nReported by the page:\n  ' + problems.join('\n  '))
  console.log(`\n${results.filter(r => r[0]).length} of ${results.length} browser checks passed`)
  process.exitCode = results.length && results.every(r => r[0]) && !problems.length ? 0 : 1
}
