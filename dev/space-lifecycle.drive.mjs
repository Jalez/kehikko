/*
 * A space's lifecycle in the space picker (`src/canvas/SpacePicker.tsx`, `SpaceSetAside.tsx`), on a scratch host
 * (`dev/scratch-host.mjs`), in WebKit and Chromium:
 *
 *     node dev/space-lifecycle.drive.mjs     # BROWSERS=chromium to run one, SHOTS=<dir> for pictures
 *
 * project-a has Methods and Results and stands on Methods. Going into Results in the list, "Delete space…" asks once
 * with what is filed under it, and the second press marks it deleted: it leaves the list and folds under "Set aside" (per space; Root lists all).
 * Restore puts it back with one press. "Move to…" on Results puts it under Methods, through the move writer, and the
 * list stays on Results where it now is, while the project still stands on Methods. Then Results is deleted again,
 * and "Delete permanently…" asks once and deletes it for good.
 */
import { bootHost, fixtureEpic, scratch } from './scratch-host.mjs'

const BROWSERS = (process.env.BROWSERS ?? 'webkit,chromium').split(',').filter(Boolean)
const CEILING = 15000
const pw = await import('playwright-core')
const failures = []
const say = (line) => console.log(line)
const expect = (ok, what) => {
  say(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
}

const PAGE = await bootHost('space-lifecycle')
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
const tree = async () => (await (await fetch(`${api}/host/epics?project=${a.id}`)).json()).spaces ?? []
const shape = (nodes) => nodes.map((node) => (node.children.length ? `${node.id}(${shape(node.children)})` : node.id)).join(',')

async function drive(kind, first) {
  let browser
  try {
    browser = await pw[kind].launch()
  } catch (error) {
    failures.push(`${kind}: cannot launch (${String(error.message).split('\n')[0]})`)
    return
  }
  /* Each browser starts as the first did: Methods and Results side by side, the project on Methods. */
  if (!first) {
    const now = await tree()
    if (now.some((one) => one.id === 'methods' && one.children.some((child) => child.id === 'results'))) await send('POST', '/host/spaces', { project: a.id, move: { path: ['methods', 'results'], parent: [] } })
  }
  await send('PATCH', '/host/subject', { project: a.id, epic: 'methods' })
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  await context.addCookies([scratch.cookie])
  const page = await context.newPage()
  page.on('pageerror', (error) => failures.push(`${kind}: the page threw: ${error.message}`))
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-frame]', { state: 'attached', timeout: 30000 })
  const picker = page.locator('button[aria-label="the space this project is on"]')
  const projectName = await page.locator('button[aria-label="switch project"]').innerText()
  if (!projectName.includes('project-a')) {
    await page.locator('button[aria-label="switch project"]').click()
    await page.locator('[role="menuitem"]', { hasText: 'project-a' }).first().click()
  }
  await page.waitForFunction(() => document.querySelector('button[aria-label="the space this project is on"]')?.textContent?.includes('Methods'), null, { timeout: CEILING })
  const shot = async (name) => {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${kind}.png` })
  }
  const open = async () => {
    if (!(await page.locator('[data-space-picker]').isVisible().catch(() => false))) await picker.click()
    await page.locator('[data-space-picker]').waitFor({ state: 'visible', timeout: CEILING })
    /* The list opens at the space the person is in; these rows are Root's, one step up. */
    const up = page.locator('[data-space-picker] [data-space-crumbs] button[data-space-crumb=""]')
    if (await up.count()) await up.click()
  }
  const into = async (key) => {
    await page.locator(`[data-space-picker] [data-space-row="${key}"]`).hover()
    await page.locator(`[data-space-picker] [data-space-row="${key}"] [data-space-into]`).click()
    await page.waitForSelector(`[data-space-picker] [data-space-head][data-space-row="${key}"]`, { timeout: CEILING })
  }
  const headAction = async (what) => {
    await page.locator('[data-space-picker] [data-space-head]').hover()
    await page.locator(`[data-space-picker] [data-space-head] [${what}]`).click()
  }
  /* A row's actions show under the pointer, as on every row of the bar's lists (`MenuRow`). */
  const asideAction = async (key, what) => {
    await page.locator(`[data-space-picker] [data-space-set-aside-row="${key}"]`).hover()
    await page.locator(`[data-space-picker] [data-space-set-aside-row="${key}"] [${what}]`).click()
  }
  const appears = (selector) => page.waitForSelector(selector, { timeout: CEILING }).then(() => true, () => false)
  const goes = (selector) => page.waitForSelector(selector, { state: 'detached', timeout: CEILING }).then(() => true, () => false)

  /* Delete space…: asks once, with what is filed under it, then marks it deleted. */
  await open()
  await into('results')
  await headAction('data-space-remove')
  const asked = await page.locator('[data-space-picker]').getByText('Filed under Results').first().waitFor({ state: 'visible', timeout: CEILING }).then(() => true, () => false)
  expect(asked, `${kind}: the first press of Delete space… says what is filed under Results`)
  await shot('lifecycle-delete-asked')
  await headAction('data-space-remove')
  expect(await goes('[data-space-picker] [data-space-row="results"]'), `${kind}: the second press takes Results out of the list`)
  expect(!shape(await tree()).includes('results'), `${kind}: and out of the tree (${shape(await tree())})`)
  expect(await appears('[data-space-picker] [data-space-set-aside]'), `${kind}: "Set aside" is at the list's foot`)
  await page.locator('[data-space-picker] [data-space-set-aside] button[aria-expanded]').click()
  await shot('lifecycle-deleted')
  await asideAction('results', 'data-space-restore')
  expect(await appears('[data-space-picker] [data-space-row="results"]'), `${kind}: Restore puts Results back in the list with one press`)
  expect(shape(await tree()).includes('results'), `${kind}: and in the tree (${shape(await tree())})`)

  /* Move to…: under Methods; the list stays on Results, the project on Methods. */
  await into('results')
  await headAction('data-space-move')
  await page.evaluate(() => {
    const seen = (window.__heads = [])
    const look = () => {
      const now = `${document.querySelector('[data-space-picker]') ? 'open' : 'closed'}:${document.querySelector('[data-space-picker] [data-space-head]')?.getAttribute('data-space-row') ?? '-'}`
      if (seen.at(-1)?.[1] !== now) seen.push([Math.round(performance.now()), now])
    }
    look()
    window.__headsTimer = setInterval(look, 10)
  })
  await page.locator('[data-space-picker] [data-space-move-to="methods"]').click()
  const moved = await page.waitForFunction(() => document.querySelector('[data-space-picker] [data-space-head]')?.getAttribute('data-space-row') === 'methods/results', null, { timeout: CEILING }).then(() => true, () => false)
  await page.waitForTimeout(500)
  const heads = await page.evaluate(() => (clearInterval(window.__headsTimer), window.__heads.map(([t, h]) => `${t} ${h}`).join(' → ')))
  expect(moved, `${kind}: after Move to… Methods the list stays on Results, now Methods › Results (${heads})`)
  expect(shape(await tree()) === 'methods(results)', `${kind}: the tree has Results under Methods (${shape(await tree())})`)
  expect((await picker.innerText()).includes('Methods') && !(await picker.innerText()).includes('Results'), `${kind}: the project still stands on Methods (${(await picker.innerText()).trim()})`)
  await shot('lifecycle-moved')

  /* Delete permanently…: only from Deleted, asking once. */
  await headAction('data-space-remove')
  await headAction('data-space-remove')
  expect(await appears('[data-space-picker] [data-space-set-aside]'), `${kind}: deleted again, under Set aside in Methods, where the list went`)
  const fold = page.locator('[data-space-picker] [data-space-set-aside] button[aria-expanded]')
  if ((await fold.getAttribute('aria-expanded')) !== 'true') await fold.click()
  await asideAction('methods/results', 'data-space-purge')
  expect(await appears('[data-space-picker] [data-space-purge-why]'), `${kind}: the first press of Delete permanently… says what goes`)
  await asideAction('methods/results', 'data-space-purge')
  expect(await goes('[data-space-picker] [data-space-set-aside]'), `${kind}: the second deletes it for good, and Set aside is empty`)
  const gone = await (await fetch(`${api}/host/spaces/deleted?project=${a.id}`)).json()
  expect(gone.deleted.length === 0, `${kind}: the host holds no deleted space (${JSON.stringify(gone.deleted)})`)

  /* For the next browser: Results again, beside Methods. */
  fixtureEpic(a.path, 'results', 'Results')
  await context.close()
  await browser.close()
}

try {
  let first = true
  for (const kind of BROWSERS) {
    await drive(kind, first)
    first = false
  }
} catch (error) {
  /* Without this a throw is lost: `process.exit` below would say "all good" and exit 0. */
  failures.push(`the drive itself failed: ${error?.stack ?? error}`)
} finally {
  if (failures.length) say(`\n${failures.length} failed:\n${failures.join('\n')}`)
  else say('\nall good')
  process.exit(failures.length ? 1 : 0)
}
