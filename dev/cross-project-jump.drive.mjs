/*
 * A module's jump into ANOTHER project (protocol 2.28.0, `view.goto { project, show }`), pressed with
 * a real pointer in the module's own page, on a scratch host (`dev/scratch-host.mjs`), in WebKit and
 * Chromium:
 *
 *     node dev/cross-project-jump.drive.mjs          # BROWSERS=chromium to run one
 *
 * Alpha has a "jump" button asking for project-b's epic `plan` and the agent session `s-1`; Gamma
 * says it shows agent sessions (`shows`); Beta says nothing. Pressing it must switch to project-b by
 * the calm switch (no visible move after the incoming kehikko is shown — project-b is visited once
 * first, so its pages are kept, as `dev/calm-switch.drive.mjs` judges a revisit), land on epic
 * `plan`, answer `moved`, and tell `context.show` to Gamma and not to Beta.
 * (A project the host does not hold is `test/navigate.test.ts`'s.)
 *
 * Then, back in project-a, a place pinned in project-b is picked from the bar's Pinned menu: it
 * must go by the same calm switch to epic `plan`, and the Pin button must be filled there.
 */
import { openProjects, projectName, untilProject } from './bar-controls.mjs'
import { SAMPLER, movesAfterShown, movesSaid, shownAtIn, stopSampling } from './calm-samples.mjs'
import { untilPressable } from './module-page.mjs'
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
const PAGE = await bootHost('cross-project-jump', {
  standin: (id, at) => {
    projectB = at('project-b')
    if (id === 'kehikot.alpha') {
      return { STANDIN_JUMP: JSON.stringify({ project: at('project-b'), epic: 'plan', show: { subject: 'agent-session', id: 's-1' } }) }
    }
    if (id === 'kehikot.gamma') return { STANDIN_SHOWS: '1' }
    return {}
  },
})

const send = async (method, path, body) => {
  const response = await fetch(`http://127.0.0.1:${scratch.api}${path}`, {
    method,
    headers: { 'content-type': 'application/json', origin: `http://127.0.0.1:${scratch.page}` },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  return response.json()
}
const listed = await (await fetch(`http://127.0.0.1:${scratch.api}/host/canvases`)).json()
const b = listed.projects.find((one) => one.path === projectB)
await fixtureEpic(b.path, 'plan', 'Plan')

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
  const switchTo = async (row) => {
    await openProjects(page)
    await page.locator('[role="menuitem"]', { hasText: row }).first().click()
    await untilProject(page, row)
    await page.waitForTimeout(1500)
  }
  /* project-b once by the person's own switch, so the jump back to it is a revisit. */
  await switchTo('project-b')
  /* A pinned place in project-b — its kehikko, epic `plan` — as the bar's Pin button would pin it. */
  const now = await (await fetch(`http://127.0.0.1:${scratch.api}/host/canvases`)).json()
  const bKehikko = now.canvases.find((one) => one.project === b.id && one.key)
  await send('POST', '/host/pinned-places', { pin: { project: b.id, kehikko: bKehikko?.key ?? null, epic: 'plan', scope: 'epic', parts: [] } })
  /* A pin made elsewhere is read when the window comes to the front (`usePinnedPlaces`): brought there now, so the bar
     draws its Pinned menu first. Read as the projects menu's press focuses the window, it would push the bar along
     under that menu, which the UI guard counts as the menu's doing (`menu-no-layout-shift`). */
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await page.locator('[data-testid="pinned-menu"]').waitFor({ timeout: 10000 })
  await page.waitForTimeout(300)
  await switchTo('project-a')
  expect((await project()).includes('project-a'), `${kind}: standing in project-a before the jump`)

  const alpha = page.frameLocator('[data-frame="kehikot.alpha"] iframe, iframe[data-frame="kehikot.alpha"]').first()
  await alpha.locator('#jump').waitFor({ timeout: 20000 })
  /* Standing in project-a is also its page being on project-a's epic, and answering: pressed before
     it is either, the press is of a page on its way. Read from here (`inPage`'s reason). */
  const standing = async () => `${await alpha.locator('#greeted').innerText().catch(() => '')} on ${await alpha.locator('#told').innerText().catch(() => '')}`
  for (const until = Date.now() + 20000; (await standing()) !== 'greeted on methods' && Date.now() < until; ) await page.waitForTimeout(50)
  expect((await standing()) === 'greeted on methods', `${kind}: Alpha's page is greeted, on project-a's epic methods (${await standing()})`)
  /* Pressed where the page is the topmost thing (`untilPressable`, CLAUDE.md): a press that lands on something
     of the host's over it — the second browser of a run comes to a host the first one left a mark on — never
     reaches the page, and the drive went on as though it had. */
  await untilPressable(page, alpha, alpha.locator('#jump'))
  await page.evaluate(SAMPLER)
  await alpha.locator('#jump').click()
  const arrived = await untilProject(page, 'project-b').then(() => true, () => false)
  expect(arrived, `${kind}: the jump switched to project-b`)
  await page.waitForTimeout(1800)
  const seen = await stopSampling(page)
  expect(shownAtIn(seen.samples) > 0, `${kind}: it went by the calm switch (prepared out of sight, then shown)`)
  const moves = movesAfterShown(seen)
  expect(moves?.length === 0, `${kind}: nothing visible moved after the incoming kehikko was shown (${movesSaid(moves, seen)})`)

  const gamma = page.frameLocator('iframe[data-frame="kehikot.gamma"], [data-frame="kehikot.gamma"] iframe').first()
  const beta = page.frameLocator('iframe[data-frame="kehikot.beta"], [data-frame="kehikot.beta"] iframe').first()
  const toldGamma = await gamma.locator('#told').innerText()
  expect(toldGamma === 'plan', `${kind}: the pages are on project-b's epic plan (${toldGamma})`)
  const shown = await gamma.locator('body').getAttribute('data-shown')
  expect(shown === 'agent-session:s-1', `${kind}: Gamma, which shows agent sessions, was told the session (${shown})`)
  const notBeta = await beta.locator('body').getAttribute('data-shown')
  expect(notBeta === null, `${kind}: Beta, which says nothing of it, was not told (${notBeta})`)
  const answered = await alpha.locator('body').getAttribute('data-jumped').catch(() => null)
  expect(answered === 'moved', `${kind}: Alpha's jump was answered moved (${answered}, its button ${(await alpha.locator('body').getAttribute('data-jump-pressed')) ?? 'never pressed'}: ${await alpha.locator('#jumped').innerText().catch((error) => error.message.split('\n')[0])})`)

  /* A pinned place in project-b, picked from the bar's Pinned menu while standing in project-a:
     the same path as the person's own switch (the calm switch), landing on the pinned epic. */
  await switchTo('project-a')
  await page.evaluate(SAMPLER)
  await page.locator('[data-testid="pinned-menu"]').click()
  const row = page.locator('[data-pinned]', { hasText: 'project-b' }).first()
  const listed = await row.waitFor({ timeout: 6000 }).then(() => true, () => false)
  expect(listed, `${kind}: the Pinned menu lists the place pinned in project-b`)
  if (listed) {
    await row.click()
    const there = await untilProject(page, 'project-b').then(() => true, () => false)
    expect(there, `${kind}: picking the pinned place switched to project-b`)
    await page.waitForTimeout(1800)
    const pinSeen = await stopSampling(page)
    expect(shownAtIn(pinSeen.samples) > 0, `${kind}: the pinned place was gone to by the calm switch`)
    const toldPin = await gamma.locator('#told').innerText()
    expect(toldPin === 'plan', `${kind}: the pages are on the pinned epic plan (${toldPin})`)
    const filled = await page.locator('[data-testid="pin-here"]').getAttribute('aria-pressed')
    expect(filled === 'true', `${kind}: the Pin button is filled at the pinned place (${filled})`)
  }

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
