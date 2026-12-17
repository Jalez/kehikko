import { chromium, webkit } from 'playwright-core'
import { mkdirSync } from 'node:fs'
const [url, engine] = process.argv.slice(2)
mkdirSync('shots', { recursive: true })
const browser = await (engine === 'webkit' ? webkit : chromium).launch()
let bad = 0
const say = (ok, what) => { if (!ok) bad++; console.log('PROBE', engine, ok ? 'ok  ' : 'FAIL', what) }
const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
const page = await context.newPage()
const got = [], errors = []
page.on('request', (r) => { if (/\/assets\/.*\.js/.test(r.url())) got.push(r.url().split('/').pop()) })
page.on('pageerror', (e) => errors.push(e.message))
await page.goto(url, { waitUntil: 'domcontentloaded' })
await page.waitForSelector('[data-crumb-current]:not([disabled])', { timeout: 30000 })
await page.waitForTimeout(2000)
say(got.length === 1 && /^index-/.test(got[0]), `first load fetched only ${got.join(', ')}`)
const open = async (what, act, selector, shot) => {
  const before = got.length, t = Date.now()
  await act()
  const seen = await page.waitForSelector(selector, { timeout: 10000 }).then(() => true, () => false)
  say(seen, `${what}: shown after ${Date.now() - t} ms, fetched ${got.slice(before).join(', ') || 'nothing'}`)
  await page.waitForTimeout(400)
  await page.screenshot({ path: `shots/${engine}-${shot}.png` })
  const inside = await page.evaluate((s) => !!document.activeElement?.closest(s), '[role="dialog"], .driver-popover, body')
  say(inside, `${what}: focus on ${await page.evaluate(() => document.activeElement?.getAttribute('role') + ' ' + (document.activeElement?.closest('[role=dialog]') ? 'in the dialog' : 'outside a dialog'))}`)
}
const shut = async () => { await page.keyboard.press('Escape'); await page.waitForSelector('[role="dialog"]', { state: 'detached', timeout: 5000 }).catch(() => say(false, 'a dialog did not close')) }
const chord = () => page.keyboard.press('Meta+Comma')
await open('the host’s tools', () => page.locator('button[aria-label^="tools"]').first().click(), '[role="dialog"]', 'tools'); await shut()
await open('settings', chord, '[data-settings="app"] [role="tab"][data-state="active"]', 'settings'); await shut()
await open('settings again', chord, '[data-settings="app"] [role="tab"][data-state="active"]', 'settings-2'); await shut()
await open('introduction', () => page.evaluate(() => window.dispatchEvent(new Event('kehikot:open-intro'))), '[role="dialog"] [data-intro-picture]', 'intro'); await shut()
await open('layout picker', () => page.evaluate(() => window.dispatchEvent(new CustomEvent('kehikot:open-layouts', { detail: 'new' }))), '[role="dialog"] input', 'layouts'); await shut()
await open('tour', () => page.evaluate(() => window.dispatchEvent(new CustomEvent('kehikot:open-tour', { detail: 'over' }))), '.driver-popover', 'tour')
say(errors.length === 0, `page errors: ${errors.join(' | ') || 'none'}`)
const old = await context.newPage()
await old.route(/assets\/Windows-/, (r) => r.fulfill({ status: 404, body: 'gone' }))
await old.goto(url.replace(/\/\?.*/, '/'), { waitUntil: 'domcontentloaded' }).catch(() => {})
await old.goto(page.url()); await old.waitForSelector('[data-crumb-current]:not([disabled])', { timeout: 30000 })
await old.keyboard.press('Meta+Comma')
say(await old.waitForSelector('[data-window-missing]', { timeout: 10000 }).then(() => true, () => false), 'a file that is gone: said in a window')
await old.waitForTimeout(400); await old.screenshot({ path: `shots/${engine}-missing.png` })
await browser.close()
process.exit(bad ? 1 : 0)
