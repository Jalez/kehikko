/*
 * A go from the Inbox and Go back, on a scratch host (`dev/scratch-host.mjs`),
 * in WebKit and Chromium:
 *
 *     node dev/go-back.drive.mjs          # BROWSERS=chromium to run one, SHOTS=<dir> for pictures
 *
 * Alpha, a stand-in, shows the person's Inbox (`STANDIN_INBOX`) and reports the
 * items. The person stands in project-a on Methods, on the kehikko Wide, with
 * a ref picked. A row to the kehikko Tall on Results, Alt+Shift+N, and a row
 * into project-b must each move at once and leave ONE mark that says where the
 * person was; Go back, reached with Tab and pressed with Enter, must put them
 * back there — project, kehikko, space and picks — and the mark goes. A row to
 * where they are leaves none, and their own pickers leave none and take one away.
 */
import { bootHost, scratch } from './scratch-host.mjs'

const BROWSERS = (process.env.BROWSERS ?? 'webkit,chromium').split(',').filter(Boolean)
const pw = await import('playwright-core')
const failures = []
const say = (line) => console.log(line)
const expect = (ok, what) => {
  say(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
}

let projectB = ''
const PAGE = await bootHost('go-back', {
  standin: (id, at) => {
    projectB = at('project-b')
    return id === 'kehikot.alpha' ? { STANDIN_INBOX: '1', STANDIN_ACTIVITY: '[]' } : {}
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
const a = listed.projects.find((one) => one.path.endsWith('project-a'))
await send('POST', '/host/epics', { project: b.id, slug: 'plan', title: 'Plan' })
/* The host's own door, as an agent calls it. */
const tool = (name, args) =>
  fetch(`${api}/mcp`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  }).then((response) => response.json())
const keyOf = (project, name) => listed.canvases.find((one) => one.project === project && one.name === name).key
const ITEMS = [
  { id: 'row', state: 'attention', label: 'Row', place: { kehikko: keyOf(a.id, 'Tall'), epic: 'results' } },
  { id: 'same', state: 'working', label: 'Same', place: { kehikko: keyOf(a.id, 'Wide'), epic: 'methods' } },
  { id: 'away', state: 'working', label: 'Away', project: projectB, place: { kehikko: keyOf(b.id, 'Tall'), epic: 'plan' } },
]

async function drive(kind, colorScheme) {
  let browser
  try {
    browser = await pw[kind].launch()
  } catch (error) {
    failures.push(`${kind}: cannot launch (${String(error.message).split('\n')[0]})`)
    return
  }
  await send('POST', '/host/settings', { appearance: { theme: colorScheme } })
  await send('PATCH', '/host/subject', { project: a.id, epic: 'methods', selection: ['gh#7'] })
  const draft = (await send('POST', '/host/canvases', { name: 'Draft', project: a.id, placements: [{ i: 'kehikot.alpha', x: 0, y: 0, w: 24, h: 56 }] })).canvas.id
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, colorScheme })
  const page = await context.newPage()
  page.on('pageerror', (error) => failures.push(`${kind}: the page threw: ${error.message}`))
  page.on('framenavigated', (one) => say(`nav +${Date.now() % 1000000} ${one.url()}`))
  page.on('response', (one) => /inbox|host.open|health/.test(one.url()) && say(`res +${Date.now() % 1000000} ${one.request().method()} ${one.status()} ${one.url()}`))
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-frame]', { state: 'attached', timeout: 30000 })
  const at = async () => ({
    project: await page.locator('button[aria-label="switch project"]').innerText(),
    kehikko: await page.locator('button[aria-label="switch kehikko"]').innerText(),
    subject: await (await fetch(`${api}/host/canvases`)).json().then((got) => got.subjects),
  })
  const standing = async () => {
    const { project, kehikko, subject } = await at()
    const id = project.includes('project-b') ? b.id : a.id
    const row = subject.find((one) => one.project === id)
    return `${project.trim()} / ${kehikko.trim()} / ${row?.epic ?? ''} / ${(row?.selection ?? []).join(',')}`
  }
  const pick = async (button, row) => {
    await page.locator(`button[aria-label="${button}"]`).click()
    await page.locator('[role="menuitem"]', { hasText: row }).first().click()
    await page.waitForTimeout(1500)
  }
  const shot = async (name) => {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${colorScheme}-${kind}.png` })
  }
  const inbox = async () => {
    for (let tries = 0; tries < 60; tries += 1) {
      for (const frame of page.frames()) if (await frame.locator('#inbox').count().catch(() => 0)) return frame
      await page.waitForTimeout(200)
    }
    throw new Error('the stand-in Inbox never loaded')
  }
  const mark = page.locator('[data-jump-mark]')
  const said = async () => ((await mark.count()) ? (await mark.first().innerText()).replace(/\s+/g, ' ') : '')

  if ((await at()).project.includes('project-b')) await pick('switch project', 'project-a')
  if (!(await at()).kehikko.includes('Wide')) await pick('switch kehikko', 'Wide')
  let frame = await inbox()
  await frame.waitForFunction(() => document.getElementById('greeted')?.textContent === 'greeted', null, { timeout: 30000 })
  await page.waitForTimeout(1500)
  const start = await standing()
  expect(start === 'project-a / Wide / methods / gh#7', `${kind}: standing in project-a on Wide, Methods, gh#7 picked (${start})`)
  await frame.evaluate((items) => window.__standin.activity.splice(0, 9, ...items), ITEMS)
  say(`clicking +${Date.now() % 1000000}`)
  await frame.locator('#report').click()
  await frame.locator('[data-item="away"]').waitFor({ timeout: 10000 }).catch(async (error) => {
    throw new Error(`${error.message}; the page: ${await frame.evaluate(() => `${JSON.stringify(document.body.dataset)} ${window.__standin.activity.length} items to report, greeted ${document.getElementById('greeted').textContent}, inbox ${document.getElementById('inbox').innerHTML}`)}; the host: ${JSON.stringify(await (await fetch(`${api}/host/inbox?project=${a.id}`)).json()).slice(0, 600)}`)
  })

  /* A row, and back with the keyboard alone. */
  await frame.locator('[data-item="row"]').click()
  await page.waitForTimeout(1500)
  expect((await standing()).startsWith('project-a / Tall / results'), `${kind}: the row went at once (${await standing()})`)
  expect((await mark.count()) === 1, `${kind}: one mark`)
  expect((await said()).includes('Went here from the Inbox. You were at Methods · Wide.'), `${kind}: it says where the person was (${await said()})`)
  await shot('go-back')
  const back = page.locator('[data-jump-back]')
  let reached = false
  await page.locator('button[aria-label="switch kehikko"]').focus()
  for (let press = 0; press < 80 && !reached; press += 1) {
    await page.keyboard.press(kind === 'webkit' ? 'Alt+Tab' : 'Tab')
    reached = await back.evaluate((element) => element === document.activeElement).catch(() => false)
  }
  expect(reached, `${kind}: Tab reaches Go back`)
  if (process.env.SHOTS) await page.waitForTimeout(400)
  await shot('go-back-focus')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(2000)
  expect((await standing()) === start, `${kind}: Enter on it puts the person back exactly (${await standing()})`)
  expect((await mark.count()) === 0, `${kind}: the mark goes once used`)

  /* Where they are: nothing is left. */
  frame = await inbox()
  await frame.locator('[data-item="same"]').click()
  await page.waitForTimeout(1000)
  expect((await mark.count()) === 0, `${kind}: a go to where they are leaves none`)

  /* Alt+Shift+N moves at once, and leaves the mark. */
  await page.locator('button[aria-label="switch kehikko"]').focus()
  await page.keyboard.press('Alt+Shift+KeyN')
  await page.waitForTimeout(1500)
  expect((await standing()).startsWith('project-a / Tall / results'), `${kind}: Alt+Shift+N went at once (${await standing()})`)
  expect((await mark.count()) === 1 && (await said()).includes('You were at Methods · Wide.'), `${kind}: and left one mark (${await said()})`)

  /* Another go from there: one mark, back to where THAT go began. */
  frame = await inbox()
  await frame.locator('[data-item="away"]').click()
  await page.waitForFunction(() => document.querySelector('button[aria-label="switch project"]')?.textContent?.includes('project-b'), null, { timeout: 15000 })
  await page.waitForTimeout(2000)
  expect((await standing()).startsWith('project-b / Tall / plan'), `${kind}: went into project-b (${await standing()})`)
  expect((await mark.count()) === 1 && (await said()).includes('You were at project-a › Results · Tall.'), `${kind}: one mark, from where this go began (${await said()})`)
  await shot('go-back-project')
  await page.setViewportSize({ width: 420, height: 700 })
  await page.waitForTimeout(600)
  await shot('go-back-narrow')
  await page.setViewportSize({ width: 1400, height: 900 })
  await page.waitForTimeout(600)
  await back.click()
  await page.waitForFunction(() => document.querySelector('button[aria-label="switch project"]')?.textContent?.includes('project-a'), null, { timeout: 15000 })
  await page.waitForTimeout(2000)
  expect((await standing()).startsWith('project-a / Tall / results'), `${kind}: Go back, in project-a again (${await standing()})`)
  expect((await mark.count()) === 0, `${kind}: no mark after it`)

  /* Their own move takes one away, and leaves none. */
  frame = await inbox()
  await frame.locator('[data-item="same"]').click()
  await page.waitForTimeout(1500)
  expect((await mark.count()) === 1, `${kind}: a mark again`)
  await pick('switch kehikko', 'Tall')
  expect((await mark.count()) === 0, `${kind}: the person's own move takes it away`)

  /* The kehikko of the way back, deleted meanwhile (from another window, which an agent's new one lets this page hear of). */
  await pick('switch kehikko', 'Draft')
  frame = await inbox()
  await frame.locator('[data-item="row"]').click()
  await page.waitForTimeout(1500)
  expect((await said()).includes('You were at'), `${kind}: gone to from Draft (${await said()})`)
  await fetch(`${api}/host/canvases/${draft}`, { method: 'DELETE', headers: { origin: `http://127.0.0.1:${scratch.page}` } })
  await tool('create_kehikko', { project: 'project-b', name: `Heard ${kind} ${colorScheme}` })
  await page.waitForTimeout(2500)
  expect((await said()).includes('The kehikko Draft is gone; Go back returns to the rest.'), `${kind}: its kehikko gone, it says so (${await said()})`)
  await shot('go-back-gone')

  await context.close()
  await browser.close()
}

try {
  for (const kind of BROWSERS) for (const scheme of (process.env.SCHEMES ?? 'light').split(',')) await drive(kind, scheme)
} catch (error) {
  failures.push(String(error?.stack ?? error))
} finally {
  if (failures.length) say(`\n${failures.length} failed:\n${failures.join('\n')}`)
  else say('\nall good')
  process.exit(failures.length ? 1 : 0)
}
