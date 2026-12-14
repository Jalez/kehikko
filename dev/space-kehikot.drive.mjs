/*
 * Each space's one kehikko (`src/shared/spaceKehikot.ts`), on a scratch host
 * (`dev/scratch-host.mjs`), in WebKit and Chromium:
 *
 *     node dev/space-kehikot.drive.mjs     # BROWSERS=chromium to run one, SHOTS=<dir> for pictures
 *
 * The person stands in project-a on Methods, on the kehikko Wide, every space using Wide.
 * They pick Tall there and go to Results with the space picker: Wide. Back to Methods with the
 * picker opens Tall — in ONE calm switch: prepared once, and nothing visible moves after it is shown
 * (`dev/calm-samples.mjs`). Results opens Wide again; another project and back opens Wide, the one
 * left in the space project-a stands in; and a reload opens it too. The host holds what was looked
 * at (`GET /host/space-kehikot`).
 */
import { hereName, openAllSpaces, openProjects, projectName, untilHere, untilProject } from './bar-controls.mjs'
import { SAMPLER, movesAfterShown, movesSaid, shownAtIn, stopSampling } from './calm-samples.mjs'
import { bootHost, lookedAt, scratch } from './scratch-host.mjs'

const BROWSERS = (process.env.BROWSERS ?? 'webkit,chromium').split(',').filter(Boolean)
const CEILING = 15000
const pw = await import('playwright-core')
const failures = []
const say = (line) => console.log(line)
const expect = (ok, what) => {
  say(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
}

const PAGE = await bootHost('space-kehikot')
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
const keyOf = (name) => listed.canvases.find((one) => one.project === a.id && one.name === name).key

async function drive(kind) {
  let browser
  try {
    browser = await pw[kind].launch()
  } catch (error) {
    failures.push(`${kind}: cannot launch (${String(error.message).split('\n')[0]})`)
    return
  }
  /* Each browser starts where the first did: on Methods, every space last looked at on Wide. */
  await send('PATCH', '/host/subject', { project: a.id, epic: 'methods' })
  await lookedAt('Wide')
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  await context.addCookies([scratch.cookie])
  const page = await context.newPage()
  page.on('pageerror', (error) => failures.push(`${kind}: the page threw: ${error.message}`))
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-frame]', { state: 'attached', timeout: 30000 })

  const text = (label) => page.locator(`button[aria-label="${label}"]`).innerText().then((said) => said.trim())
  const standing = async () => `${(await projectName(page)).trim()} / ${(await hereName(page)).trim()} / ${await text('switch kehikko')}`
  const settled = () =>
    page.waitForFunction(() => (document.querySelector('[data-switch]')?.getAttribute('data-switch') ?? 'shown') === 'shown', null, { timeout: CEILING, polling: 50 }).catch(() => {})
  const until = (label, want) =>
    page.waitForFunction(([label, want]) => document.querySelector(`button[aria-label="${label}"]`)?.textContent?.includes(want), [label, want], { timeout: CEILING }).then(() => true, () => false)
  const choose = async (kind, row) => {
    if (kind === 'project') await openProjects(page)
    else await page.locator(`button[aria-label="switch ${kind}"]`).click()
    await page.locator('[role="menuitem"]', { hasText: row }).first().click()
    if (kind === 'project') await untilProject(page, row, CEILING).catch(() => {})
    else await until(`switch ${kind}`, row)
    await settled()
  }
  const toSpace = async (slug, title) => {
    await openAllSpaces(page, CEILING)
    /* The list opens at the space the person is in; these rows are Root's, one step up. */
    const up = page.locator('[data-space-picker] [data-space-crumbs] button[data-space-crumb=""]')
    if (await up.count()) await up.click()
    const row = page.locator(`[data-space-picker] [data-space-row="${slug}"] button`, { hasText: title }).first()
    await row.waitFor({ state: 'visible', timeout: CEILING })
    await row.click()
    await untilHere(page, title, CEILING).catch(() => {})
    await settled()
  }
  const shot = async (name) => {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${kind}.png` })
  }

  if (!(await projectName(page)).includes('project-a')) await choose('project', 'project-a')
  await settled()
  const start = await standing()
  expect(start === 'project-a / Methods / Wide', `${kind}: standing in project-a on Methods, on Wide (${start})`)

  await choose('kehikko', 'Tall')
  await toSpace('results', 'Results')
  expect((await standing()) === 'project-a / Results / Wide', `${kind}: the space picker to Results opens Wide, the one last looked at there (${await standing()})`)

  /* Back to Methods, watched on every frame: Tall, in one switch. */
  await page.evaluate(SAMPLER)
  await toSpace('methods', 'Methods')
  await page.waitForTimeout(600)
  const seen = await stopSampling(page)
  expect((await standing()) === 'project-a / Methods / Tall', `${kind}: Methods opens Tall, the one last looked at there (${await standing()})`)
  const phases = seen.samples.map((one) => one.phase)
  const prepared = phases.filter((one, at) => one === 'preparing' && phases[at - 1] !== 'preparing').length
  expect(prepared === 1, `${kind}: one switch, the space and its kehikko together (prepared ${prepared} times: ${[...new Set(phases)].join(' → ')})`)
  expect(shownAtIn(seen.samples) > 0, `${kind}: by the calm switch (prepared out of sight, then shown)`)
  const moves = movesAfterShown(seen)
  expect(moves?.length === 0, `${kind}: nothing visible moved after it was shown (${movesSaid(moves, seen)})`)
  await shot('space-kehikot-methods')

  await toSpace('results', 'Results')
  expect((await standing()) === 'project-a / Results / Wide', `${kind}: Results opens Wide again (${await standing()})`)

  /* Another project and back: the kehikko left in the space project-a stands in, not its first. */
  await choose('project', 'project-b')
  await choose('project', 'project-a')
  expect((await standing()) === 'project-a / Results / Wide', `${kind}: project-b and back opens Wide on Results (${await standing()})`)
  await toSpace('methods', 'Methods')
  expect((await standing()) === 'project-a / Methods / Tall', `${kind}: and Methods Tall (${await standing()})`)

  /* A reload: the kehikko last looked at in the space it stands in. */
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-frame]', { state: 'attached', timeout: 30000 })
  await until('switch kehikko', 'Tall')
  await settled()
  expect((await standing()) === 'project-a / Methods / Tall', `${kind}: a reload opens Tall on Methods (${await standing()})`)

  const kept = await (await fetch(`${api}/host/space-kehikot`)).json()
  const mine = kept.remembered?.[String(a.id)] ?? {}
  expect(mine.methods === keyOf('Tall') && mine.results === keyOf('Wide'), `${kind}: the host holds Methods → Tall and Results → Wide (${JSON.stringify(mine)})`)

  await context.close()
  await browser.close()
}

try {
  for (const kind of BROWSERS) await drive(kind)
} catch (error) {
  /* Without this a throw is lost: `process.exit` below would say "all good" and exit 0. */
  failures.push(`the drive itself failed: ${error?.stack ?? error}`)
} finally {
  if (failures.length) say(`\n${failures.length} failed:\n${failures.join('\n')}`)
  else say('\nall good')
  process.exit(failures.length ? 1 : 0)
}
