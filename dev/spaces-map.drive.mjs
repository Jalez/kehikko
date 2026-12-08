/*
 * The Spaces Map (protocol 2.121.0, `src/canvas/SpacesMap.tsx`), on a scratch host (`dev/scratch-host.mjs`), in WebKit
 * and Chromium:
 *
 *     node dev/spaces-map.drive.mjs     # BROWSERS=chromium to run one, SHOTS=<dir> for pictures
 *
 * The bar's Map button opens the map over the canvas with every space folded; a press unfolds one; Esc closes it and M
 * opens it again; the space picker's map icon opens one space's map alone. With Map and flows turned off for the
 * project (`POST /host/map/setting`), the button and the icons are gone and M does nothing; turned on, they are back.
 * A space's Sessions opens the side panel beside the map, and pressed again closes it.
 */
import { bootHost, scratch } from './scratch-host.mjs'

const BROWSERS = (process.env.BROWSERS ?? 'webkit,chromium').split(',').filter(Boolean)
const CEILING = 15000
const pw = await import('playwright-core')
const failures = []
const say = (line) => console.log(line)
const expect = (ok, what) => {
  say(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
}

const PAGE = await bootHost('spaces-map')
const api = `http://127.0.0.1:${scratch.api}`
const send = async (method, path, body) => {
  const response = await fetch(`${api}${path}`, {
    method,
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${scratch.page}` },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  return response.json()
}
const listed = await (await fetch(`${api}/host/canvases`)).json()
const a = listed.projects.find((one) => one.path.endsWith('project-a'))

async function drive(kind) {
  let browser
  try {
    browser = await pw[kind].launch()
  } catch (error) {
    failures.push(`${kind}: cannot launch (${String(error.message).split('\n')[0]})`)
    return
  }
  await send('PATCH', '/host/subject', { project: a.id, epic: 'methods' })
  await send('POST', '/host/map/setting', { project: a.id, on: true })
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  const page = await context.newPage()
  page.on('pageerror', (error) => failures.push(`${kind}: the page threw: ${error.message}`))
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-frame]', { state: 'attached', timeout: 30000 })
  const shot = async (name) => {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${kind}.png` })
  }
  const open = () => page.locator('[data-spaces-map]').count().then((n) => n > 0)

  const button = page.locator('[data-map-button]')
  await button.waitFor({ state: 'visible', timeout: CEILING })
  await button.click()
  await page.waitForSelector('[data-spaces-map] [data-map-space]', { timeout: CEILING })
  const folded = await page.locator('[data-map-space][data-map-folded]').count()
  const all = await page.locator('[data-map-space]').count()
  expect(all > 0 && folded === all, `${kind}: the Map opens with every space folded (${folded} of ${all})`)
  await shot('spaces-map-folded')

  await page.locator('[data-map-fold="methods"]').click()
  const unfolded = await page.waitForSelector('[data-map-space="methods"]:not([data-map-folded])', { timeout: CEILING }).then(() => true, () => false)
  expect(unfolded, `${kind}: a press unfolds Methods`)
  const badge = page.locator('[data-map-space="methods"] [data-state-badge]').first()
  expect(((await badge.getAttribute('aria-label')) ?? '').length > 0 && (await badge.innerText()).trim() === '', `${kind}: a badge is an icon with its word as its spoken name`)
  await shot('spaces-map-methods')

  /* The side panel: a space's Sessions opens its list (no agent works on a scratch host, so it says so), beside the map. */
  await page.locator('[data-map-pick="methods"]').click()
  const panel = await page.waitForSelector('[data-map-panel="methods"] [data-map-panel-list]', { timeout: CEILING }).then(() => true, () => false)
  expect(panel, `${kind}: Sessions opens Methods' side panel with its list`)
  const beside = await page.evaluate(() => {
    const body = document.querySelector('[data-map-body]')?.getBoundingClientRect()
    const side = document.querySelector('[data-map-panel]')?.getBoundingClientRect()
    return Boolean(body && side && side.width > 200 && side.left >= body.right - 1)
  })
  expect(beside, `${kind}: the panel stands beside the map, not over it`)
  const views = await (await fetch(`${api}/host/map/views`)).json()
  expect(views.ok === true && Array.isArray(views.views), `${kind}: the host says which agent views the panel can frame`)
  await shot('spaces-map-panel')
  await page.locator('[data-map-pick="methods"]').click()
  expect((await page.locator('[data-map-panel]').count()) === 0, `${kind}: pressed again, the panel closes`)

  await page.keyboard.press('Escape')
  expect(!(await open()), `${kind}: Esc closes the Map`)
  await page.locator('body').click({ position: { x: 5, y: 600 } }).catch(() => {})
  await page.keyboard.press('m')
  expect(await page.waitForSelector('[data-spaces-map]', { timeout: CEILING }).then(() => true, () => false), `${kind}: M opens it`)
  await page.keyboard.press('Escape')

  await page.locator('button[aria-label="the space this project is on"]').click()
  /* The list opens at the space the person is in; Results is Root's, one step up. */
  const up = page.locator('[data-space-picker] [data-space-crumbs] button[data-space-crumb=""]')
  if (await up.count()) await up.click()
  /* A row's actions show under the pointer, as on every row of the bar's lists (`MenuRow`). */
  await page.locator('[data-space-picker] [data-space-row="results"]').hover()
  const icon = page.locator('[data-space-picker] [data-space-map="results"]')
  await icon.waitFor({ state: 'visible', timeout: CEILING })
  await icon.click()
  await page.waitForSelector('[data-spaces-map] [data-map-space]', { timeout: CEILING })
  const only = await page.locator('[data-map-space]').evaluateAll((all) => all.map((one) => one.getAttribute('data-map-space')))
  expect(only.length === 1 && only[0] === 'results', `${kind}: the picker's map icon opens Results' map alone (${only.join(', ')})`)
  await page.keyboard.press('Escape')

  await send('POST', '/host/map/setting', { project: a.id, on: false })
  const gone = await page.waitForFunction(() => !document.querySelector('[data-map-button]'), null, { timeout: CEILING }).then(() => true, () => false)
  expect(gone, `${kind}: with Map and flows off, the Map button is gone`)
  await page.keyboard.press('m')
  await page.waitForTimeout(300)
  expect(!(await open()), `${kind}: and M does nothing`)
  await send('POST', '/host/map/setting', { project: a.id, on: true })
  expect(await page.waitForSelector('[data-map-button]', { timeout: CEILING }).then(() => true, () => false), `${kind}: turned on again, it is back`)

  await context.close()
  await browser.close()
}

try {
  for (const kind of BROWSERS) await drive(kind)
} catch (error) {
  failures.push(`the drive itself failed: ${error?.stack ?? error}`)
} finally {
  if (failures.length) say(`\n${failures.length} failed:\n${failures.join('\n')}`)
  else say('\nall good')
  process.exit(failures.length ? 1 : 0)
}
