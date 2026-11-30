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
await send('POST', '/host/epics', { project: b.id, slug: 'plan', title: 'Plan' })

/* Every container and page, with its rectangle and whether it can be seen, on every painted frame. */
const SAMPLER = () => {
  const seen = (element) => {
    let opacity = 1
    for (let at = element; at && at !== document.documentElement; at = at.parentElement) {
      const style = getComputedStyle(at)
      if (style.display === 'none') return 0
      opacity *= Number(style.opacity)
    }
    return getComputedStyle(element).visibility === 'hidden' ? 0 : opacity
  }
  window.__samples = []
  window.__sampling = true
  const tick = () => {
    if (!window.__sampling) return
    const rows = []
    for (const element of document.querySelectorAll('[data-module], [data-frame]')) {
      const box = element.getBoundingClientRect()
      const id = element.getAttribute('data-module') ?? element.getAttribute('data-frame')
      rows.push({ what: `${element.hasAttribute('data-frame') ? 'page' : 'container'} ${id}`, x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height), seen: seen(element) })
    }
    window.__samples.push({ phase: document.querySelector('[data-switch]')?.getAttribute('data-switch') ?? null, rows })
    requestAnimationFrame(tick)
  }
  tick()
}
const movesIn = (samples, from) => {
  const moves = []
  for (let i = Math.max(1, from); i < samples.length; i += 1) {
    const before = new Map(samples[i - 1].rows.map((row) => [row.what, row]))
    for (const row of samples[i].rows) {
      const was = before.get(row.what)
      if (!was || was.seen <= 0.02 || row.seen <= 0.02) continue
      if (was.x !== row.x || was.y !== row.y || was.w !== row.w || was.h !== row.h) {
        moves.push(`${row.what} ${was.x},${was.y} ${was.w}x${was.h} → ${row.x},${row.y} ${row.w}x${row.h}, seen ${row.seen.toFixed(2)}, ${i - from + 1} frames after, ${samples[i].phase ?? 'shown'}`)
      }
    }
  }
  return moves
}
/** The moves, in words: what moved, and how long after it was shown. */
const saidOf = (shownAt, moves) => (moves === null ? 'never shown' : moves.length ? `shown at frame ${shownAt}: ${moves.join('; ')}` : '0')

async function drive(kind) {
  let browser
  try {
    browser = await pw[kind].launch()
  } catch (error) {
    failures.push(`${kind}: cannot launch (${String(error.message).split('\n')[0]})`)
    return
  }
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  const page = await context.newPage()
  page.on('pageerror', (error) => failures.push(`${kind}: the page threw: ${error.message}`))
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('[data-frame]', { state: 'attached', timeout: 30000 })
  const project = () => page.locator('button[aria-label="switch project"]').innerText()
  const switchTo = async (row) => {
    await page.locator('button[aria-label="switch project"]').click()
    await page.locator('[role="menuitem"]', { hasText: row }).first().click()
    await page.waitForFunction((want) => document.querySelector('button[aria-label="switch project"]')?.textContent?.includes(want), row, { timeout: 15000 })
    await page.waitForTimeout(1500)
  }
  /* project-b once by the person's own switch, so the jump back to it is a revisit. */
  await switchTo('project-b')
  /* A pinned place in project-b — its kehikko, epic `plan` — as the bar's Pin button would pin it. */
  const now = await (await fetch(`http://127.0.0.1:${scratch.api}/host/canvases`)).json()
  const bKehikko = now.canvases.find((one) => one.project === b.id && one.key)
  await send('POST', '/host/pinned-places', { pin: { project: b.id, kehikko: bKehikko?.key ?? null, epic: 'plan', scope: 'epic', parts: [] } })
  await switchTo('project-a')
  expect((await project()).includes('project-a'), `${kind}: standing in project-a before the jump`)

  const alpha = page.frameLocator('[data-frame="kehikot.alpha"] iframe, iframe[data-frame="kehikot.alpha"]').first()
  await alpha.locator('#jump').waitFor({ timeout: 20000 })
  await page.evaluate(SAMPLER)
  await alpha.locator('#jump').click()
  const arrived = await page
    .waitForFunction(() => document.querySelector('button[aria-label="switch project"]')?.textContent?.includes('project-b'), null, { timeout: 15000 })
    .then(() => true, () => false)
  expect(arrived, `${kind}: the jump switched to project-b`)
  await page.waitForTimeout(1800)
  const samples = await page.evaluate(() => ((window.__sampling = false), window.__samples))
  const shownAt = samples.findIndex((s, i) => i > 0 && s.phase !== 'preparing' && samples.slice(0, i).some((p) => p.phase === 'preparing'))
  expect(shownAt > 0, `${kind}: it went by the calm switch (prepared out of sight, then shown)`)
  const after = shownAt < 0 ? null : movesIn(samples, shownAt + 1)
  expect(after?.length === 0, `${kind}: nothing visible moved after the incoming kehikko was shown (${saidOf(shownAt, after)})`)

  const gamma = page.frameLocator('iframe[data-frame="kehikot.gamma"], [data-frame="kehikot.gamma"] iframe').first()
  const beta = page.frameLocator('iframe[data-frame="kehikot.beta"], [data-frame="kehikot.beta"] iframe').first()
  const toldGamma = await gamma.locator('#told').innerText()
  expect(toldGamma === 'plan', `${kind}: the pages are on project-b's epic plan (${toldGamma})`)
  const shown = await gamma.locator('body').getAttribute('data-shown')
  expect(shown === 'agent-session:s-1', `${kind}: Gamma, which shows agent sessions, was told the session (${shown})`)
  const notBeta = await beta.locator('body').getAttribute('data-shown')
  expect(notBeta === null, `${kind}: Beta, which says nothing of it, was not told (${notBeta})`)
  const answered = await alpha.locator('body').getAttribute('data-jumped').catch(() => null)
  expect(answered === 'moved', `${kind}: Alpha's jump was answered moved (${answered}: ${await alpha.locator('#jumped').innerText().catch((error) => error.message.split('\n')[0])})`)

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
    const there = await page
      .waitForFunction(() => document.querySelector('button[aria-label="switch project"]')?.textContent?.includes('project-b'), null, { timeout: 15000 })
      .then(() => true, () => false)
    expect(there, `${kind}: picking the pinned place switched to project-b`)
    await page.waitForTimeout(1800)
    const pinSamples = await page.evaluate(() => ((window.__sampling = false), window.__samples))
    const pinShownAt = pinSamples.findIndex((s, i) => i > 0 && s.phase !== 'preparing' && pinSamples.slice(0, i).some((p) => p.phase === 'preparing'))
    expect(pinShownAt > 0, `${kind}: the pinned place was gone to by the calm switch`)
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
