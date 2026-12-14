/*
 * A module has an agent started through the host (`services.call`, protocol 2.116.0), pressed with a real
 * pointer in a module's own page, on a scratch host (`dev/scratch-host.mjs`) with stand-in agent modules
 * (`test/fixtures/agent-standin/`), in WebKit and Chromium. `test/service-calls-browser.test.ts` runs it on
 * bee (see "Browser tests run on bee" in CLAUDE.md), where `BROWSERS=chromium` runs one.
 *
 * - A press opens the host's dialog, with the whole brief as text and the focus on it; nothing is started by
 *   opening it, and Escape starts nothing. With no press there is no dialog.
 * - It fits at 900 to 200 pixels: Start and Cancel in view, nothing cut off sideways.
 * - Start by the keyboard: one conversation, vouched for, where the person stands; Open tells its container
 *   which one. Pressed again, the same start is shown and nothing is started twice.
 * - Two agents and none primary: the cubes, the one chosen made primary; what it could not do, in words.
 * - A module's server starts one for a conversation, with no dialog and a line in the Inbox; not when the
 *   person says Never, which is in Settings › Conversations.
 *
 * `SHOTS=<folder>` keeps pictures; `SHOTS_PRINT=1` prints each as a line of base64 instead.
 */
import { join } from 'node:path'
import { untilPressable } from './module-page.mjs'
import { HOST, bootHost, freePort, scratch } from './scratch-host.mjs'

const BROWSERS = (process.env.BROWSERS ?? 'webkit,chromium').split(',').filter(Boolean)
const SHOTS = process.env.SHOTS ?? null
const PRINT = process.env.SHOTS_PRINT === '1'
const BUN = process.env.BUN ?? 'bun'
/* For a machine under load: a ceiling, not a pace. */
const CEILING = 30_000
const AGENT = join(HOST, 'test/fixtures/agent-standin/server.ts')
const BODY = {
  title: 'Wire the parser to the reader',
  brief: ['--not-a-flag The step is “Wire the parser to the reader”.', '', ...Array.from({ length: 24 }, (_, i) => `${i + 1}. Read chapter ${i + 1}, then say what it needs.`), '', 'It is done when <b>every test passes</b> and [this](https://example.org) is ‮gniht‬ closed.'].join('\n'),
}
const SHOWN = BODY.brief.replace(/[‬‮]/g, '')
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
const PLANNER = 'kehikot.beta'
const PAGE = await bootHost('kehikko-service-calls', {
  standin: (id) => (id === PLANNER ? { STANDIN_STARTS: JSON.stringify(BODY) } : {}),
  modules: async ({ origins, start }) => {
    const out = []
    for (const [id, name, more] of [
      ['kehikot.helper', 'Helper', { STANDIN_BOOT_MS: '1200' }],
      ['kehikot.broken', 'Broken', { STANDIN_BOOT_MS: '300', STANDIN_FAILS: 'its program is not signed in.' }],
    ]) {
      const port = (ports[id] = await freePort())
      start(BUN, [AGENT, id, name, String(port), origins.join(' ')], `${name}.log`, { env: more })
      out.push({ id, name, port })
    }
    return out
  },
})
ports[PLANNER] = scratch.modules.find((one) => one.id === PLANNER).port
const api = `http://127.0.0.1:${scratch.api}`
const headers = { 'content-type': 'application/json', origin: new URL(PAGE).origin, 'sec-fetch-site': 'same-origin' }
const send = async (method, path, body, as = headers) => {
  const response = await fetch(`${api}${path}`, { method, headers: as, body: JSON.stringify(body) })
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  return response.json()
}
const listed = await (await fetch(`${api}/host/canvases`)).json()
const project = listed.projects[0]
const canvas = listed.canvases.find((one) => one.project === project.id)
const place = (agents) =>
  send('PATCH', `/host/canvases/${canvas.id}`, {
    placements: [{ i: PLANNER, x: 0, y: 0, w: 12, h: 40 }, ...agents.map((i, at) => ({ i, x: 12, y: at * 20, w: 12, h: 20 }))],
  })
const seen = async (id) => (await fetch(`http://127.0.0.1:${ports[id]}/seen`)).json()
const inboxLines = async () => ((await (await fetch(`${api}/host/inbox?project=${project.id}`, { headers })).json()).open ?? []).filter((one) => one.module === 'kehikko.starts')

async function drive(kind) {
  /* Ten minutes is how long the same one is the same: each browser's is another. */
  const title = `${BODY.title} (${kind})`
  await place(['kehikot.helper'])
  await send('POST', '/host/kehikko-settings', { kehikko: canvas.id, primary: null })
  await send('POST', '/host/settings', { starts: { rule: 'limits' } })
  const browser = await pw[kind].launch()
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, colorScheme: 'dark' })
  await context.addCookies([scratch.cookie])
  const page = await context.newPage()
  page.on('pageerror', (error) => failures.push(`${kind}: the page threw: ${error.message} ${error.stack ?? ''}`))
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
  const settle = async () => {
    await page.waitForSelector(`iframe[data-frame="${PLANNER}"], [data-frame="${PLANNER}"] iframe`, { state: 'attached', timeout: CEILING })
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
  const planner = frame(PLANNER)
  const dialog = page.locator('[data-start-dialog]')
  const shot = async (name) => {
    if (kind !== 'webkit') return
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) })
    if (PRINT) say(`SHOT ${name}.jpg ${(await page.screenshot({ type: 'jpeg', quality: 70 })).toString('base64')}`)
  }
  const asked = () => planner.locator('body').getAttribute('data-asked')
  const press = async () => {
    await untilPressable(page, planner, planner.locator('#start'), CEILING)
    await planner.locator('#start').click({ timeout: CEILING })
    await dialog.waitFor({ timeout: CEILING })
  }
  /* This browser's own title, so that neither finds the other's start. */
  await planner.locator('body').evaluate((_body, t) => {
    const button = document.getElementById('start')
    button.addEventListener('click', (event) => {
      event.stopImmediatePropagation()
      void window.__askStart(t)
    }, { capture: true })
  }, title)

  /* 1. With no press, no dialog. */
  /* On a timer, past every activation, and with nothing read meanwhile: what a driver evaluates in a page,
     a read of an attribute too, is run as a person's gesture. */
  await planner.locator('body').evaluate((_body, t) => void setTimeout(() => void window.__askStart(t), 8000), title)
  await sleep(11_000)
  expect(await until(async () => (await asked()) === 'declined'), `${kind}: asked with no press, it is declined`)
  expect((await dialog.count()) === 0, `${kind}: and no dialog opens`)

  /* 2. A press: the dialog, the whole text, the focus on it, nothing started. */
  await press()
  expect((await dialog.locator('[data-start-brief]').textContent()) === SHOWN, `${kind}: the whole brief is shown, as text`)
  expect((await dialog.locator('[data-start-brief] *').count()) === 0, `${kind}: none of it is markup`)
  expect(await page.evaluate(() => Boolean(document.activeElement?.hasAttribute('data-start-brief'))), `${kind}: the focus is on the text, not on Start`)
  expect(await until(async () => (await asked()) === 'asked'), `${kind}: the module is told that the person was asked`)
  expect(await dialog.locator('[data-modal-body]').evaluate((node) => node.scrollTop === 0), `${kind}: and who asks and where it works are in view`)
  await shot('1-dialog')
  for (const [width, height] of [
    [900, 700],
    [600, 700],
    [380, 700],
    [280, 640],
    [200, 640],
  ]) {
    await page.setViewportSize({ width, height })
    await sleep(350)
    const fit = await dialog.evaluate((node) => {
      const box = node.getBoundingClientRect()
      const inside = (one) => {
        const at = one.getBoundingClientRect()
        return at.width > 0 && at.left >= 0 && at.right <= innerWidth + 0.5 && at.top >= 0 && at.bottom <= innerHeight + 0.5
      }
      const body = node.querySelector('[data-modal-body]')
      return { box: box.left >= 0 && box.right <= innerWidth + 0.5 && box.bottom <= innerHeight + 0.5, start: inside(node.querySelector('[data-start-go]')), cancel: inside(node.querySelector('[data-start-cancel]')), sideways: body.scrollWidth - body.clientWidth, room: body.clientHeight }
    })
    expect(fit.box && fit.start && fit.cancel && fit.sideways <= 0 && fit.room > 80, `${kind}: it fits at ${width} (${JSON.stringify(fit)})`)
    await shot(`2-at-${width}`)
  }
  await page.setViewportSize({ width: 1400, height: 900 })
  await sleep(350)
  const before = (await seen('kehikot.helper')).length
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached', timeout: CEILING })
  expect((await seen('kehikot.helper')).length === before, `${kind}: Escape starts nothing`)

  /* 3. Started by the keyboard, and opened. Once the press that closed the dialog is no activation any more:
     a press into a frame that has the keyboard already is not one the host sees (`ServiceCallDoor`). */
  await sleep(6500)
  await press()
  await until(async () => dialog.locator('[data-start-go]').isEnabled())
  for (let i = 0; i < 12 && !(await page.evaluate(() => document.activeElement?.hasAttribute('data-start-go'))); i += 1) await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await dialog.locator('[data-start-state="starting"], [data-start-state="started"]').first().waitFor({ timeout: CEILING })
  await shot('3-starting')
  await dialog.locator('[data-start-state="started"]').waitFor({ timeout: CEILING })
  expect(
    await dialog.evaluate((node) => {
      const said = node.querySelector('[data-start-state]').getBoundingClientRect()
      const box = node.getBoundingClientRect()
      return said.height > 0 && said.top >= box.top && said.bottom <= box.bottom && node.contains(document.activeElement)
    }),
    `${kind}: what became of it is in view, and the keyboard stayed in the dialog`,
  )
  await shot('4-started')
  const given = (await seen('kehikot.helper')).slice(before)
  expect(given.length === 1, `${kind}: one conversation was started (${given.length})`)
  /* What was shown, and after it only the host's own paragraph on where a start in a space works
     (`briefOnDemand`, `src/shared/worktreeOnDemand.ts`): the dialog shows the module's brief, never that. */
  const sent = given[0]?.brief ?? ''
  const own = sent.startsWith(`${SHOWN}\n\n`) ? sent.slice(SHOWN.length + 2) : null
  expect(own !== null && own.startsWith('Where you work: ') && !own.includes('\n') && given[0]?.title === title, `${kind}: with exactly what was shown, and where it works said after it (${JSON.stringify({ after: own, title: given[0]?.title })})`)
  expect(given[0]?.place?.kehikko === canvas.key && given[0]?.place?.epic === 'methods', `${kind}: where the person stands (${JSON.stringify(given[0]?.place)})`)
  expect(given[0]?.project === project.path && given[0]?.asker?.module === PLANNER && given[0]?.asker?.session === undefined, `${kind}: in the project, with who asked (${JSON.stringify(given[0]?.asker)})`)
  await dialog.locator('[data-start-open]').click()
  await dialog.waitFor({ state: 'detached', timeout: CEILING })
  const opened = () => frame('kehikot.helper').locator('body').getAttribute('data-opened')
  expect(await until(async () => (await opened()) === given[0].conversation), `${kind}: Open tells the agent's container which conversation`)

  /* 4. Pressed again: the same one. */
  await sleep(6500)
  await press()
  await dialog.locator('[data-start-state="started"]').waitFor({ timeout: CEILING })
  expect((await dialog.locator('[data-start-go]').count()) === 0, `${kind}: pressed again, it is shown as it stands`)
  await shot('5-had')
  await dialog.locator('[data-start-cancel]').click()
  await dialog.waitFor({ state: 'detached', timeout: CEILING })
  expect((await seen('kehikot.helper')).length === before + 1, `${kind}: and nothing is started twice`)

  /* 5. Two agents, none primary. */
  await place(['kehikot.helper', 'kehikot.broken'])
  await page.reload({ waitUntil: 'domcontentloaded' })
  await settle()
  await planner.locator('body').evaluate((_body, t) => {
    const button = document.getElementById('start')
    button.addEventListener('click', (event) => {
      event.stopImmediatePropagation()
      void window.__askStart(t)
    }, { capture: true })
  }, `${title}, with another`)
  await press()
  await dialog.locator('[data-agent-cube="kehikot.broken"]').click()
  await page.setViewportSize({ width: 380, height: 700 })
  await sleep(350)
  await shot('6-which-agent')
  await page.setViewportSize({ width: 1400, height: 900 })
  await until(async () => dialog.locator('[data-start-go]').isEnabled())
  await dialog.locator('[data-start-go]').click()
  await dialog.locator('[data-start-state="failed"]').waitFor({ timeout: CEILING })
  const why = await dialog.locator('[data-start-state="failed"]').innerText()
  expect(why.includes('its program is not signed in'), `${kind}: what it could not do is said (${why})`)
  expect((await dialog.locator('[data-start-again]').count()) === 1, `${kind}: with another try`)
  await shot('7-failed')
  const kept = await (await fetch(`${api}/host/kehikko-settings?kehikko=${canvas.id}`, { headers })).json()
  expect(kept.primary === 'kehikot.broken', `${kind}: the one chosen is the kehikko's primary agent (${kept.primary})`)
  await dialog.locator('[data-start-cancel]').click()
  await dialog.waitFor({ state: 'detached', timeout: CEILING })
  await send('POST', '/host/kehikko-settings', { kehikko: canvas.id, primary: 'kehikot.helper' })

  /* 6. A module's server, for a conversation: no dialog, a line in the Inbox; Never stops it. */
  const token = `drive-${kind}-${Date.now().toString(36)}`.padEnd(30, 'x')
  await send('POST', '/host/place', { module: 'kehikot.helper', token, projectId: project.uid, project: project.path, kehikko: canvas.key }, { 'content-type': 'application/json' })
  await fetch(`http://127.0.0.1:${ports['kehikot.helper']}/record`, { method: 'POST', body: JSON.stringify({ token, place: { conversation: `manager-${kind}`, epic: 'results', parts: [], kehikko: canvas.key, facts: { running: true, working: true } } }) })
  const call = async (what) => (await fetch(`http://127.0.0.1:${ports[PLANNER]}/ask-start?token=${token}&title=${encodeURIComponent(what)}`)).json()
  const step = `Step for ${kind}`
  const got = await call(step)
  expect(got.outcome === 'answered' && got.answer?.outcome === 'started' && !('session' in got.answer), `${kind}: a conversation's call is answered (${JSON.stringify(got)})`)
  const task = (await seen('kehikot.helper')).find((one) => one.title === step)
  expect(task?.place?.epic === 'results' && task?.asker?.session === `manager-${kind}`, `${kind}: at the conversation's place, with who asked (${JSON.stringify([task?.place, task?.asker])})`)
  expect((await dialog.count()) === 0, `${kind}: with no dialog`)
  expect(await until(async () => (await inboxLines()).some((one) => one.label === `Started “${step}” with Helper`)), `${kind}: a line in the Inbox says so`)
  expect((await call(step)).why.includes('within the last ten minutes'), `${kind}: the same again is refused in words`)
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('kehikot:settings', { detail: 'hook' })))
  const never = page.locator('[data-agent-starts] input[value="never"]')
  await never.waitFor({ timeout: CEILING })
  await never.scrollIntoViewIfNeeded()
  /* The person's number, typed: it holds from the next start on, in the words too, and ends none that is at work. */
  const most = page.locator('[data-agent-starts-count="running"]')
  const keptMost = async () => (await (await fetch(`${api}/host/settings`, { headers })).json()).starts.most.running
  expect((await most.inputValue()) === '4', `${kind}: four at work at once unless the person says another`)
  await shot('8-settings')
  await most.fill('1')
  await most.press('Enter')
  expect(await until(async () => (await keptMost()) === 1), `${kind}: the number the person typed is kept`)
  expect(await until(async () => (await page.locator('[data-agent-starts]').innerText()).includes('at most 1 at work at once')), `${kind}: the rule says it`)
  const full = await call(`${step}, past one`)
  expect(full.outcome === 'declined' && full.why.includes('the person said at most 1 at once'), `${kind}: it holds at once, in words (${JSON.stringify(full)})`)
  /* One past the most (`STARTS_MOST.running`, 100 since #741) is refused in words, never clamped and saved:
     what is kept stays, and the field goes back to it. */
  await most.fill('101')
  await page.locator('[data-agent-starts-count="hour"]').focus()
  const refusedInWords = async () => (await page.locator('[data-agent-starts-most] [role="alert"]').count()) > 0
  expect(
    await until(async () => (await refusedInWords()) && (await keptMost()) === 1 && (await most.inputValue()) === '1'),
    `${kind}: one past the most is refused in words, and what is kept stays (kept ${await keptMost()}, field ${await most.inputValue()})`,
  )
  await most.fill('4')
  await most.press('Enter')
  expect(await until(async () => (await keptMost()) === 4), `${kind}: and it is four again`)
  await never.check()
  expect(await until(async () => (await page.locator('[data-agent-starts]').getAttribute('data-agent-starts')) === 'never'), `${kind}: Settings › Conversations says never`)
  await page.setViewportSize({ width: 380, height: 700 })
  await sleep(350)
  await never.scrollIntoViewIfNeeded()
  const fields = await page.locator('[data-agent-starts-most]').evaluate((one) => ({ over: one.scrollWidth - one.clientWidth, right: one.getBoundingClientRect().right, window: window.innerWidth }))
  expect(fields.over <= 0 && fields.right <= fields.window, `${kind}: the numbers fit at 380 (${JSON.stringify(fields)})`)
  await shot('9-settings-at-380')
  expect((await call(`${step}, again`)).why.includes('the person said agents may not start agents'), `${kind}: and then none is started`)
  await browser.close()
}

try {
  for (const kind of BROWSERS) await drive(kind)
} catch (error) {
  failures.push(String(error?.stack ?? error))
} finally {
  if (failures.length) say(`\n${failures.length} failed:\n${failures.join('\n')}`)
  else say('\nall good')
  process.exit(failures.length ? 1 : 0)
}
