/*
 * Adopting a tracker item no space names (protocol 2.88.0), pressed with a real pointer in an Inbox
 * module's own page, on a scratch host (`dev/scratch-host.mjs`) with stand-in agent modules
 * (`test/fixtures/agent-standin/`) that accept a task at once and start it afterwards (2.99.0), in
 * WebKit and Chromium. `test/adopt-browser.test.ts` runs it on bee (see "Browser tests run on bee" in
 * CLAUDE.md), where `BROWSERS=chromium` runs one.
 *
 * - The dialog stays when the agent accepts; the conversation is filed where the person stands, so the
 *   agent's own container lists it; the dialog shows it in the module's own page; nothing on the canvas
 *   is lit or focused.
 * - A proposal made at the host's door reaches the open dialog, and one press adopts.
 * - An agent that cannot start says why in the dialog, with another try and the picker.
 * - An agent's page whose answers take longer than its looks (`STANDIN_PAGE_MS`) has one out at every reload
 *   of the canvas, and throws nothing for it: WebKit ends it with “Load failed”.
 * - With no agent on the kehikko: the installed ones, one of them not running, which is started for it.
 * - Several waiting at once: one conversation for all of them; closed, its card stays bottom-right, through
 *   a reload; a proposal changes it; Stop (by the keyboard) stops it, and a late proposal is refused.
 *
 * `INBOX_DIR=<a built Inbox module's folder>` presses in that instead of the stand-in Inbox.
 * `SHOTS=<folder>` keeps pictures of the dialog.
 */
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { HOST, bootHost, freePort, scratch } from './scratch-host.mjs'

const BROWSERS = (process.env.BROWSERS ?? 'webkit,chromium').split(',').filter(Boolean)
const INBOX_DIR = process.env.INBOX_DIR ?? null
const SHOTS = process.env.SHOTS ?? null
const BUN = process.env.BUN ?? 'bun'
/* For a machine under load: a ceiling, not a pace. */
const CEILING = 30_000
const AGENT = join(HOST, 'test/fixtures/agent-standin/server.ts')
const pw = await import('playwright-core')
const failures = []
const say = (line) => console.log(line)
const expect = (ok, what) => {
  say(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
}
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
/** Whether `test` came true within the ceiling: asked from here, as WebKit holds back a cross-origin frame's own timers. */
const until = async (test) => {
  for (const end = Date.now() + CEILING; Date.now() < end; await sleep(150)) if (await Promise.resolve().then(test).catch(() => false)) return true
  return false
}

const ports = {}
let scratchEnv = null
const PAGE = await bootHost('kehikko-adopt', {
  standin: (id) => (!INBOX_DIR && id === 'kehikot.beta' ? { STANDIN_INBOX: '1' } : {}),
  modules: async ({ origins, env, start }) => {
    scratchEnv = env
    const out = []
    for (const [id, name, more] of [
      ['kehikot.helper', 'Helper', { STANDIN_BOOT_MS: '1200', STANDIN_PAGE_MS: '700' }],
      ['kehikot.broken', 'Broken', { STANDIN_BOOT_MS: '300', STANDIN_FAILS: 'its program is not signed in.' }],
    ]) {
      const port = (ports[id] = await freePort())
      start(BUN, [AGENT, id, name, String(port), origins.join(' ')], `${name}.log`, { env: more })
      out.push({ id, name, port })
    }
    if (INBOX_DIR) {
      const port = await freePort()
      start(BUN, ['run', 'serve.ts'], 'inbox.log', { cwd: INBOX_DIR, env: { PORT: String(port) } })
      out.push({ id: 'kehikot.inbox', name: 'Inbox', port })
    }
    return out
  },
  /* One the HOST starts, from a folder of its own: stopped later, so that adopting has to start it. */
  before: async ({ root }) => {
    const dir = join(root, 'rest')
    mkdirSync(dir, { recursive: true })
    const port = (ports['kehikot.rest'] = await freePort())
    writeFileSync(join(dir, 'run.sh'), `#!/bin/sh\nexec "${BUN}" "${AGENT}" kehikot.rest Rest\n`)
    chmodSync(join(dir, 'run.sh'), 0o755)
    writeFileSync(join(root, 'modules', 'kehikot.rest.json'), JSON.stringify({ url: `http://127.0.0.1:${port}`, dir, run: './run.sh' }))
  },
})
const api = `http://127.0.0.1:${scratch.api}`
const headers = { 'content-type': 'application/json', origin: new URL(PAGE).origin, 'sec-fetch-site': 'same-origin' }
const send = async (method, path, body) => {
  const response = await fetch(`${api}${path}`, { method, headers, body: JSON.stringify(body) })
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  return response.json()
}
const listed = await (await fetch(`${api}/host/canvases`)).json()
const project = listed.projects[0]
const canvas = listed.canvases.find((one) => one.project === project.id)
const inboxId = INBOX_DIR ? 'kehikot.inbox' : 'kehikot.beta'
const place = (agents) =>
  send('PATCH', `/host/canvases/${canvas.id}`, {
    placements: [{ i: inboxId, x: 0, y: 0, w: 12, h: 40 }, ...agents.map((i, at) => ({ i, x: 12, y: at * 20, w: 12, h: 20 }))],
  })
const seen = async (id) => (await (await fetch(`http://127.0.0.1:${ports[id]}/seen`)).json()).map(({ place: at, title, conversation }) => ({ place: at, title, conversation }))
const pidOf = async (id) => fetch(`http://127.0.0.1:${ports[id]}/pid`).then((one) => one.json(), () => null)
/** Whether the host reads the module answering. */
const answers = async (id) => (await (await fetch(`${api}/host/modules`, { headers })).json()).presences.find((one) => one.id === id)?.condition === 'ready'
/**
 * `propose_adoption` from the conversation the helper last started for an adoption: its key registered with
 * the host and recorded by the stand-in, as an agent module does, so the host knows which conversation calls.
 */
let tokens = 0
const propose = async (ref, epic, module = 'kehikot.helper') => {
  let conversation = null
  await until(async () => (conversation = (await seen(module)).at(-1)?.conversation ?? null) !== null)
  const token = `adopt-drive-${(tokens += 1)}-${Date.now().toString(36)}`.padEnd(30, 'x')
  await fetch(`${api}/host/place`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ module, token, projectId: project.uid, project: project.path, kehikko: canvas.key }) })
  await fetch(`http://127.0.0.1:${ports[module]}/record`, { method: 'POST', body: JSON.stringify({ token, place: { conversation, epic: null, parts: [], kehikko: canvas.key } }) })
  return (
    await fetch(`${api}/mcp?kehikot-place=${token}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'propose_adoption', arguments: { project: project.path, ref, epic, why: 'The other changes in this repository are there.' } } }),
    })
  ).text()
}
/** Every ref any space of the project names, from its own files. */
const adoptedRefs = () => {
  const dir = join(scratch.root, 'project-a/.kehikot/host')
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((one) => one.endsWith('.json') && !one.includes('before'))
    .map((one) => readFileSync(join(dir, one), 'utf8'))
    .join('\n')
}

async function drive(kind, numbers) {
  const [one, two, three] = numbers.map((n) => `!${n}`)
  /* One at a time: an Inbox may fold several of one source together. */
  const seed = (n) => execFileSync(BUN, [join(HOST, 'test/fixtures/agent-standin/seed.ts'), String(project.id), String(n)], { env: scratchEnv, cwd: HOST })
  seed(numbers[0])
  await place(['kehikot.helper'])
  const browser = await pw[kind].launch()
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, colorScheme: 'dark' })
  const page = await context.newPage()
  page.on('pageerror', (error) => failures.push(`${kind}: the page threw: ${error.message} ${error.stack ?? ''}`))
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
  /* Until the canvas takes a press: the pages greeted (no cover over them), and what the host shows a
     person who just arrived (the welcome, the question about a primary agent) put off, as they may. */
  const settle = async () => {
    await page.waitForSelector(`iframe[data-frame="${inboxId}"], [data-frame="${inboxId}"] iframe`, { state: 'attached', timeout: CEILING })
    for (let quiet = 0, tries = 0; quiet < 6 && tries < 60; tries += 1) {
      await sleep(400)
      if (await page.locator('[role="dialog"]').count()) {
        quiet = 0
        const away = page.locator('[role="dialog"] [data-primary-later], [role="dialog"] button:has-text("do it myself")')
        if (await away.count()) await away.first().click()
        else await page.keyboard.press('Escape')
      } else quiet = (await page.locator('[data-testid="module-cover"]').count()) ? 0 : quiet + 1
    }
  }
  await settle()
  const frame = (id) => page.frameLocator(`iframe[data-frame="${id}"], [data-frame="${id}"] iframe`).first()
  const dialog = page.locator('[data-adopt-dialog]')
  const shot = async (name) => {
    if (SHOTS && kind === 'webkit') await page.screenshot({ path: join(SHOTS, `${name}.png`) })
  }
  const press = async (ref) => {
    if (!INBOX_DIR) return frame(inboxId).locator(`[data-adopt$="${ref}"]`).click({ timeout: CEILING })
    const row = frame(inboxId).locator('[data-key]', { hasText: `${ref} by` }).first()
    await row.waitFor({ timeout: CEILING })
    for (let tries = 0; tries < 3 && (await row.locator('[data-row]').getAttribute('aria-expanded')) !== 'true'; tries += 1) {
      await row.locator('[data-row]').click()
      await sleep(600)
    }
    await row.locator('[data-adopt-press^="with"]').waitFor({ timeout: CEILING })
    await sleep(1500)
    await row.locator('[data-adopt-press^="with"]').click()
  }

  /* 1. The kehikko's one agent: started, shown, proposed, adopted. */
  await page.evaluate(() => {
    window.__lit = 0
    new MutationObserver(() => (window.__lit += document.querySelectorAll('[data-landed]').length)).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-landed'] })
  })
  const before = (await seen('kehikot.helper')).length
  await press(one)
  await dialog.waitFor({ timeout: CEILING })
  await dialog.locator('[data-adopt-task]').waitFor({ timeout: CEILING })
  await shot('1-starting')
  await dialog.locator('[data-adopt-task="started"]').waitFor({ timeout: CEILING })
  /* Not a wait for anything: long enough to see a dialog that would close. */
  await sleep(2500)
  expect(await dialog.isVisible(), `${kind}: the dialog stays when the agent has the item`)
  const given = (await seen('kehikot.helper')).slice(before)
  expect(given.length === 1, `${kind}: one conversation was started (${given.length})`)
  expect(given[0]?.place?.kehikko === canvas.key && given[0]?.place?.epic === 'methods', `${kind}: it is filed where the person stands (${JSON.stringify(given[0]?.place)})`)
  const view = page.frameLocator('iframe[data-adopt-view]')
  expect(await until(async () => (await view.locator('#said').innerText()).includes(`Place ${one} in a space`)), `${kind}: the dialog shows its conversation`)
  expect(await until(async () => (await frame('kehikot.helper').locator('#said').innerText()).includes(`Place ${one} in a space`)), `${kind}: its container lists it too`)
  expect((await page.evaluate(() => window.__lit)) === 0, `${kind}: nothing on the canvas was lit`)
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[data-adopt-dialog]'))), `${kind}: the keyboard stayed in the dialog`)
  await shot('2-started')
  /* Closed and pressed again: the same conversation, not another. */
  await dialog.locator('button', { hasText: /^Close$/ }).last().click()
  await dialog.waitFor({ state: 'detached' })
  await press(one)
  await dialog.locator('[data-adopt-task="started"]').waitFor({ timeout: CEILING })
  expect((await seen('kehikot.helper')).length === before + 1, `${kind}: pressed again, nothing is started twice`)
  await propose(one, 'results')
  await dialog.locator('[data-adopt-confirm="proposal"]').waitFor({ timeout: CEILING })
  expect((await dialog.locator('[data-adopt-confirm="proposal"]').innerText()) === 'Adopt into Results', `${kind}: the proposal reaches the open dialog`)
  const line = frame(inboxId).getByText('Helper proposes Results.')
  expect(await line.first().waitFor({ timeout: CEILING }).then(() => true, () => false), `${kind}: and the item's own line in the Inbox`)
  await shot('3-proposed')
  await dialog.locator('[data-adopt-confirm="proposal"]').click()
  await dialog.waitFor({ state: 'detached', timeout: CEILING })
  expect(adoptedRefs().includes(`"${one}"`), `${kind}: ${one} is in the space`)

  /* 2. Two agents, none primary: asked, made primary, and the one chosen cannot start: in words. */
  await send('POST', '/host/kehikko-settings', { kehikko: canvas.id, primary: null })
  seed(numbers[1])
  await place(['kehikot.helper', 'kehikot.broken'])
  await page.reload({ waitUntil: 'domcontentloaded' })
  await settle()
  await press(two)
  await dialog.locator('[data-adopt-choose]').waitFor({ timeout: CEILING })
  await dialog.locator('[data-agent-cube="kehikot.broken"]').click()
  await shot('4-which-agent')
  await dialog.locator('[data-adopt-confirm="agent"]').click()
  await dialog.locator('[data-adopt-task="failed"]').waitFor({ timeout: CEILING })
  const failed = await dialog.locator('[data-adopt-task="failed"]').innerText()
  expect(failed.includes('its program is not signed in'), `${kind}: an agent that cannot start says why in the dialog (${failed})`)
  expect((await dialog.locator('[data-adopt-picker]').count()) === 1 && (await dialog.locator('[data-adopt-again]').count()) === 1, `${kind}: with another try, and the picker`)
  const kept = await (await fetch(`${api}/host/kehikko-settings?kehikko=${canvas.id}`, { headers })).json()
  expect(kept.primary === 'kehikot.broken', `${kind}: the one chosen is the kehikko's primary agent (${kept.primary})`)
  await shot('5-failed')
  await dialog.locator('#adopt-epic').selectOption('methods')
  await dialog.locator('[data-adopt-confirm="picker"]').click()
  await dialog.waitFor({ state: 'detached', timeout: CEILING })
  expect(adoptedRefs().includes(`"${two}"`), `${kind}: ${two} is in the space the person chose`)

  /* 3. No agent on the kehikko, and the one chosen is not running. */
  seed(numbers[2])
  await place(['kehikot.rest'])
  await page.reload({ waitUntil: 'domcontentloaded' })
  expect(await until(() => answers('kehikot.rest')), `${kind}: the third agent runs while it is on the kehikko`)
  await place([])
  await page.reload({ waitUntil: 'domcontentloaded' })
  await settle()
  /* This drive's own stand-in, by the pid it says: off every kehikko of the project, nothing starts it again. */
  const pid = await pidOf('kehikot.rest')
  if (pid) process.kill(pid, 'SIGTERM')
  expect(await until(async () => (await pidOf('kehikot.rest')) === null && !(await answers('kehikot.rest'))), `${kind}: the third agent is not running`)
  await press(three)
  await dialog.locator('[data-adopt-choose]').waitFor({ timeout: CEILING })
  expect((await dialog.locator('#adopt-primary').count()) === 0, `${kind}: none of them can be the kehikko's primary`)
  await dialog.locator('[data-agent-cube="kehikot.rest"]').click()
  await shot('6-none-on-the-kehikko')
  await dialog.locator('[data-adopt-confirm="agent"]').click()
  await dialog.locator('[data-adopt-task="started"]').waitFor({ timeout: CEILING })
  expect((await seen('kehikot.rest')).length === 1, `${kind}: it was started and given the item`)
  expect(await until(async () => (await view.locator('#said').innerText()).includes(`Place ${three} in a space`)), `${kind}: and the dialog shows its conversation`)
  await shot('7-started-off-the-kehikko')
  await dialog.locator('button', { hasText: /^Close$/ }).last().click()
  /* That adoption goes on with the dialog closed: stopped from its card, so the next part has the kehikko to itself. */
  const going = page.locator('[data-adopt-card-state="working"], [data-adopt-card-state="starting"]').first()
  expect(await going.waitFor({ timeout: CEILING }).then(() => true, () => false), `${kind}: a closed dialog leaves its card`)
  await going.locator('[data-adopt-card-act="stop"]').click()

  /* 4. Several waiting at once: ONE conversation for all; closed, its card stays through a reload; Stop stops. */
  const group = numbers.slice(3).map((n) => `!${n}`)
  /* All three in one reading: a reading that leaves one out would end it. */
  execFileSync(BUN, [join(HOST, 'test/fixtures/agent-standin/seed.ts'), String(project.id), ...numbers.slice(3).map(String)], { env: scratchEnv, cwd: HOST })
  await place(['kehikot.helper'])
  await send('POST', '/host/kehikko-settings', { kehikko: canvas.id, primary: 'kehikot.helper' })
  await page.reload({ waitUntil: 'domcontentloaded' })
  await settle()
  const had = (await seen('kehikot.helper')).length
  await press(group[0])
  /* The dialog's own element says it holds several: not a part of it. */
  await page.locator('[data-adopt-dialog][data-adopt-many]').waitFor({ timeout: CEILING })
  /* The third part's item may still wait too (its adoption was stopped): all that wait are one adoption. */
  const waiting = async () => (await dialog.locator('[data-adopt-item]').allInnerTexts()).join('\n')
  expect(await until(async () => {
    const text = await waiting()
    return group.every((ref) => text.includes(ref))
  }), `${kind}: the three waiting are in one dialog`)
  expect(await until(async () => (await seen('kehikot.helper')).length === had + 1), `${kind}: one conversation for all three`)
  expect(/^Place [34] tracker items in spaces$/.test((await seen('kehikot.helper')).at(-1)?.title ?? ''), `${kind}: it is given all of them`)
  await shot('8-many')
  await dialog.locator('[data-adopt-close]').click()
  await dialog.waitFor({ state: 'detached' })
  const card = page.locator('[data-adopt-card-state="working"]').first()
  expect(await card.waitFor({ timeout: CEILING }).then(() => true, () => false), `${kind}: its card stays, bottom-right`)
  expect(/Adopting [34] items with Helper/.test(await card.locator('[data-adopt-card-line]').innerText()), `${kind}: the card says what goes on`)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await settle()
  expect(await card.waitFor({ timeout: CEILING }).then(() => true, () => false), `${kind}: and after a reload`)
  await propose(group[1], 'results')
  const proposed = page.locator('[data-adopt-card-state="proposed"]').first()
  expect(await proposed.waitFor({ timeout: CEILING }).then(() => true, () => false), `${kind}: a proposal changes the card`)
  await shot('9-card-proposed')
  await proposed.locator('[data-adopt-card-act="stop"]').focus()
  await page.keyboard.press('Enter')
  const stopped = page.locator('[data-adopt-card-state="stopped"]').first()
  expect(await stopped.waitFor({ timeout: CEILING }).then(() => true, () => false), `${kind}: Stop, by the keyboard, stops it`)
  expect((await propose(group[2], 'results')).includes('stopped by the person'), `${kind}: a late proposal is refused`)
  expect(group.every((ref) => !adoptedRefs().includes(`"${ref}"`)), `${kind}: nothing of it was adopted`)
  await stopped.locator('[data-adopt-card-act="close"]').click()
  await browser.close()
}

try {
  let first = 4721
  for (const kind of BROWSERS) {
    await drive(kind, [first, first + 1, first + 2, first + 5, first + 6, first + 7])
    first += 10
  }
} catch (error) {
  failures.push(String(error?.stack ?? error))
} finally {
  if (failures.length) say(`\n${failures.length} failed:\n${failures.join('\n')}`)
  else say('\nall good')
  process.exit(failures.length ? 1 : 0)
}
