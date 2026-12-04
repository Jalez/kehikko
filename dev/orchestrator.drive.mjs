/*
 * The project orchestrator's line in the bar (protocol 2.122.0, `src/canvas/OrchestratorLine.tsx`), on a scratch host
 * (`dev/scratch-host.mjs`), in WebKit and Chromium:
 *
 *     node dev/orchestrator.drive.mjs     # BROWSERS=chromium to run one, SHOTS=<dir> for pictures
 *
 * With no orchestrator chosen there is no line. Choosing a space for it (the page-only `POST /host/orchestrator/settings`,
 * as Settings sends it) puts the line in the bar; its Log opens and lists what it did; Stop turns the line to stopped
 * and offers Resume, which turns it back. With Map and flows off the line is gone.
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

const PAGE = await bootHost('orchestrator')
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
  await send('POST', '/host/orchestrator/settings', { project: a.id, space: null })
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  const page = await context.newPage()
  page.on('pageerror', (error) => failures.push(`${kind}: the page threw: ${error.message}`))
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-frame]', { state: 'attached', timeout: 30000 })
  const shot = async (name) => {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${kind}.png` })
  }
  const line = page.locator('[data-orchestrator-line]')

  await page.waitForTimeout(500)
  expect((await line.count()) === 0, `${kind}: with no orchestrator chosen there is no line`)

  await send('POST', '/host/orchestrator/settings', { project: a.id, space: ['methods'] })
  expect(await line.waitFor({ state: 'visible', timeout: CEILING }).then(() => true, () => false), `${kind}: choosing its space puts the line in the bar`)
  const said = (await page.locator('[data-orchestrator-said]').innerText()).trim()
  expect(said === 'Orchestrator has no conversation', `${kind}: unbound, the line says so (${said})`)
  await shot('orchestrator-line')

  await page.locator('[data-orchestrator-log-button]').click()
  expect(await page.waitForSelector('[data-orchestrator-log]', { timeout: CEILING }).then(() => true, () => false), `${kind}: Log opens`)
  await shot('orchestrator-log')
  await page.keyboard.press('Escape')

  await page.locator('[data-orchestrator-stop]').click()
  const stopped = await page.waitForFunction(() => document.querySelector('[data-orchestrator-said]')?.textContent?.startsWith('Orchestrator stopped'), null, { timeout: CEILING }).then(() => true, () => false)
  expect(stopped, `${kind}: Stop turns the line to stopped`)
  expect((await page.locator('[data-orchestrator-resume]').count()) === 1, `${kind}: and offers Resume`)
  await page.locator('[data-orchestrator-resume]').click()
  expect(await page.waitForSelector('[data-orchestrator-stop]', { timeout: CEILING }).then(() => true, () => false), `${kind}: Resume turns it back`)

  await send('POST', '/host/map/setting', { project: a.id, on: false })
  const gone = await page.waitForFunction(() => !document.querySelector('[data-orchestrator-line]'), null, { timeout: CEILING }).then(() => true, () => false)
  expect(gone, `${kind}: with Map and flows off, the line is gone`)
  await send('POST', '/host/map/setting', { project: a.id, on: true })
  await send('POST', '/host/orchestrator/settings', { project: a.id, space: null })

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
