/*
 * An agent's `jump` into ANOTHER project and Go back (#208), on a scratch host
 * (`dev/scratch-host.mjs`), in WebKit and Chromium:
 *
 *     node dev/agent-jump.drive.mjs          # BROWSERS=chromium to run one
 *
 * The person stands in project-a on space Methods. The host's MCP door is asked
 * `jump { project: 'project-b', epic: 'plan' }`: the page must switch to
 * project-b by the calm switch (prepared out of sight, then shown, nothing
 * visible moving after — project-b is visited once first, as
 * `dev/cross-project-jump.drive.mjs` does), land on space Plan, and say
 * "Jumped here by an agent" with Go back. Go back must put the person in
 * project-a on Methods again, on the kehikko they had, and the mark goes.
 */
import { FORWARD, hereName, openProjects, projectName, untilProject } from './bar-controls.mjs'
import { SAMPLER, movesAfterShown, movesSaid, shownAtIn, stopSampling } from './calm-samples.mjs'
import { bootHost, fixtureEpic, scratch } from './scratch-host.mjs'

const BROWSERS = (process.env.BROWSERS ?? 'webkit,chromium').split(',').filter(Boolean)
const pw = await import('playwright-core')
const failures = []
const say = (line) => console.log(line)
const expect = (ok, what) => {
  say(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
}

let projectB = ''
const PAGE = await bootHost('agent-jump', {
  standin: (_id, at) => {
    projectB = at('project-b')
    return {}
  },
})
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
const b = listed.projects.find((one) => one.path === projectB)
await fixtureEpic(b.path, 'plan', 'Plan')

/* The host's own door, as an agent calls it. */
let rpc = 1
const tool = async (name, args) => {
  const response = await fetch(`${api}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: rpc++, method: 'tools/call', params: { name, arguments: args } }),
  })
  const body = await response.json()
  return body.result?.content?.map((one) => one.text).join('\n') ?? JSON.stringify(body)
}

async function drive(kind) {
  let browser
  try {
    browser = await pw[kind].launch()
  } catch (error) {
    failures.push(`${kind}: cannot launch (${String(error.message).split('\n')[0]})`)
    return
  }
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  await context.addCookies([scratch.cookie])
  const page = await context.newPage()
  page.on('pageerror', (error) => failures.push(`${kind}: the page threw: ${error.message}`))
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-frame]', { state: 'attached', timeout: 30000 })
  const project = () => projectName(page)
  const space = () => hereName(page)
  const switchTo = async (row) => {
    await openProjects(page)
    await page.locator('[role="menuitem"]', { hasText: row }).first().click()
    await untilProject(page, row)
    await page.waitForTimeout(1500)
  }
  await switchTo('project-b')
  await switchTo('project-a')
  /* Past the door's pace, should an earlier browser's jump be recent. */
  await page.waitForTimeout(2600)
  const before = { project: await project(), space: await space(), kehikko: await page.evaluate(() => document.querySelector('button[aria-label="switch kehikko"]')?.textContent ?? '') }
  expect(before.project.includes('project-a') && before.space.trim() === 'Methods', `${kind}: standing in project-a on Methods before the jump (${before.project} / ${before.space})`)

  await page.evaluate(SAMPLER)
  const said = await tool('jump', { project: 'project-b', epic: 'plan' })
  expect(said.startsWith('Jumped the view to project project-b, space plan.'), `${kind}: the door said where it jumped (${said.split('\n')[0].slice(0, 120)})`)
  const arrived = await untilProject(page, 'project-b').then(() => true, () => false)
  expect(arrived, `${kind}: the jump switched to project-b`)
  await page.waitForTimeout(1800)
  const seen = await stopSampling(page)
  expect(shownAtIn(seen.samples) > 0, `${kind}: it went by the calm switch (prepared out of sight, then shown)`)
  const moves = movesAfterShown(seen)
  expect(moves?.length === 0, `${kind}: nothing visible moved after the incoming kehikko was shown (${movesSaid(moves, seen)})`)
  expect((await space()).trim() === 'Plan', `${kind}: landed on project-b's space Plan (${await space()})`)

  const mark = page.locator('[data-jump-mark]')
  const markText = (await mark.count()) ? await mark.innerText() : ''
  expect(markText.includes('Jumped here by an agent'), `${kind}: the kehikko says an agent jumped it (${markText.replace(/\s+/g, ' ')})`)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/agent-jump-${kind}.png` })

  await page.locator('[data-jump-back]').click()
  const back = await untilProject(page, 'project-a').then(() => true, () => false)
  expect(back, `${kind}: Go back switched to project-a again`)
  await page.waitForTimeout(1500)
  expect((await space()).trim() === 'Methods', `${kind}: Go back put the person on Methods again (${await space()})`)
  const kehikko = await page.evaluate(() => document.querySelector('button[aria-label="switch kehikko"]')?.textContent ?? '')
  expect(kehikko === before.kehikko, `${kind}: on the kehikko they had (${kehikko} / ${before.kehikko})`)
  expect((await page.locator('[data-jump-mark]').count()) === 0, `${kind}: the mark is gone after Go back`)

  /* Go back is the bar's Back: Forward goes to the jump again, and ⌘[ (Ctrl+[ off a Mac) comes back. */
  await page.locator(FORWARD).click()
  expect(await untilProject(page, 'project-b').then(() => true, () => false), `${kind}: Forward went to the jump again`)
  await page.waitForTimeout(1500)
  await page.locator('body').press(process.platform === 'darwin' ? 'Meta+BracketLeft' : 'Control+BracketLeft')
  expect(await untilProject(page, 'project-a').then(() => true, () => false), `${kind}: the shortcut went back`)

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
