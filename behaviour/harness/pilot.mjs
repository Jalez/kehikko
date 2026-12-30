/*
 * The browser for the screens tier: Playwright under node (as every drive in `dev/` runs it), told what to do
 * one line of JSON at a time on stdin and answering one line each on stdout. `behaviour/harness/page.ts` is the
 * only thing that talks to it; specs speak through the screen objects there.
 *
 *     node behaviour/harness/pilot.mjs <chromium|webkit>
 *
 * Only on bee (`dev/bee-browser-tests.sh`): the screens tier is declared with `browserTest`, so nothing starts
 * this on the Mac. Every page error and every failed request of the page's own origin is kept, and `problems`
 * hands them over: a scenario fails on those too.
 */
import { createInterface } from 'node:readline'
import { switching } from './switching.mjs'

const kind = process.argv[2] ?? 'chromium'
const pw = await import('playwright-core')
const browser = await pw[kind].launch()
const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
const page = await context.newPage()
const problems = []
page.on('pageerror', (error) => problems.push(`the page threw: ${error.message}`))
page.on('response', (response) => {
  if (response.status() >= 500) problems.push(`${response.request().method()} ${response.url()} answered ${response.status()}`)
})

const CEILING = 15_000
const locate = ({ selector, text }) => (text ? page.locator(selector, { hasText: text }).first() : page.locator(selector).first())

/* A stand-in module's own page, in its frame on the kehikko (`test/fixtures/standin/`): the frame whose page says it is `id`. */
async function standin(id) {
  const until = Date.now() + 30_000
  while (Date.now() < until) {
    for (const frame of page.frames()) if ((await frame.evaluate(() => window.__standin?.id).catch(() => null)) === id) return frame
    await page.waitForTimeout(100)
  }
  throw new Error(`${id}'s page is not on the kehikko`)
}

/* Where the pointer rests outside an element's box, inside the window: right of it, else under it, else over it. */
function outside(box, { width, height }) {
  const y = box.y + box.height / 2
  if (box.x + box.width + 40 < width) return { x: box.x + box.width + 40, y }
  if (box.y + box.height + 40 < height) return { x: box.x + box.width / 2, y: box.y + box.height + 40 }
  return { x: box.x + box.width / 2, y: Math.max(2, box.y - 40) }
}

const ops = {
  ...switching(page, standin),
  goto: async ({ url }) => {
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    /* The bar is drawn once the page has heard from its host; a kehikko with nothing on it has no frames. */
    await page.waitForSelector('[data-crumb-current]:not([disabled])', { timeout: 30_000 })
  },
  hover: async (said) => locate(said).hover({ timeout: CEILING }),
  click: async (said) => {
    await locate(said).click({ timeout: CEILING })
  },
  fill: async (said) => {
    await locate(said).fill(said.value, { timeout: CEILING })
  },
  /* A key, or a chord (`ControlOrMeta+f`), pressed with focus on the element. */
  press: async (said) => {
    await locate(said).press(said.key, { timeout: CEILING })
  },
  text: async (said) => (await locate(said).innerText({ timeout: CEILING })).trim(),
  /* How many elements match, now. */
  count: async ({ selector }) => page.locator(selector).count(),
  /* An element's attribute, once it is there; null when it has none. */
  attr: async (said) => locate(said).getAttribute(said.name, { timeout: CEILING }),
  /* Until an element is `attached` (the default), `detached`, `visible` or `hidden`. */
  wait: async ({ selector, state }) => {
    await page.locator(selector).first().waitFor({ state: state ?? 'attached', timeout: CEILING })
  },
  /* The pointer moved onto the middle of an element, as a person's hand moves it; and off it again. */
  point: async ({ selector }) => {
    const box = await page.locator(selector).first().boundingBox({ timeout: CEILING })
    if (!box) throw new Error(`"${selector}" is not drawn`)
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 })
  },
  pointAway: async ({ selector }) => {
    const box = await page.locator(selector).first().boundingBox({ timeout: CEILING })
    if (!box) throw new Error(`"${selector}" is not drawn`)
    const to = outside(box, page.viewportSize())
    await page.mouse.move(to.x, to.y, { steps: 6 })
  },
  /* In a stand-in module's own page: a click on one of its elements (focus goes there as a hand puts it), then a key
     or chord on the keyboard. Answers what the page heard: whether it held focus, and the keys it saw. */
  keyIn: async ({ module, selector, key }) => {
    const frame = await standin(module)
    await frame.locator(selector).first().click({ timeout: CEILING })
    await page.keyboard.press(key)
    /* The page writes down what it heard once the key has gone through it. */
    await page.waitForTimeout(200)
    return frame
      .evaluate(() => ({ focused: document.hasFocus(), active: document.activeElement?.id || document.activeElement?.tagName || null, keys: window.__standinKeys ?? [] }))
      .catch((error) => ({ unread: String(error?.message ?? error).split('\n')[0] }))
  },
  /* Text typed on the keyboard, wherever focus is. */
  type: async ({ text }) => {
    await page.keyboard.type(text)
  },
  /* In a stand-in module's own page: until its body says `want` under `key`. */
  pageSays: async ({ module, key, want }) => {
    const frame = await standin(module)
    const ok = await frame
      .waitForFunction(([key, want]) => (document.body.dataset[key] ?? '').includes(want), [key, want], { timeout: CEILING })
      .then(() => true, () => false)
    const had = await frame.evaluate((key) => document.body.dataset[key] ?? '', key).catch(() => '')
    if (!ok) throw new Error(`${module}'s page never said "${want}" (its ${key} is "${had}")`)
    return had
  },
  /* Until the element's text holds `want`; answers the text it had last. */
  until: async ({ selector, want }) => {
    const ok = await page
      .waitForFunction(([selector, want]) => document.querySelector(selector)?.textContent?.includes(want), [selector, want], { timeout: CEILING })
      .then(() => true, () => false)
    const had = await page.locator(selector).first().innerText().catch(() => '')
    if (!ok) throw new Error(`"${selector}" never said "${want}" (it says "${had.trim()}")`)
    return had.trim()
  },
  /* One element, as it is drawn. */
  shotOf: async (said) => {
    await locate(said).screenshot({ path: said.path, timeout: CEILING })
  },
  /* What the desktop shell's own menu says to the page: a window event. */
  tell: async ({ type, detail }) => {
    await page.evaluate(([type, detail]) => window.dispatchEvent(new CustomEvent(type, { detail })), [type, detail])
  },
  /* A mark on the page as it is now, that a reload would lose; and whether it is still there. */
  markPage: async () => {
    await page.evaluate(() => {
      globalThis.__behaviourMark = true
    })
  },
  pageMarked: async () => page.evaluate(() => globalThis.__behaviourMark === true),
  settled: async () => {
    await page
      .waitForFunction(() => (document.querySelector('[data-switch]')?.getAttribute('data-switch') ?? 'shown') === 'shown', null, { timeout: CEILING, polling: 50 })
      .catch(() => {})
  },
  /* The window's size, as a person drags it. */
  viewport: async ({ width, height }) => {
    await page.setViewportSize({ width, height })
  },
  /* Whether an element can be scrolled, down and across: `:root` is the app itself. */
  scrolls: async ({ selector }) =>
    page.evaluate((selector) => {
      const element = selector === ':root' ? document.scrollingElement : document.querySelector(selector)
      if (!element) throw new Error(`nothing is ${selector}`)
      return { down: element.scrollHeight > element.clientHeight + 1, across: element.scrollWidth > element.clientWidth + 1 }
    }, selector),
  /* An element's drawn width in pixels, once it is there. */
  width: async ({ selector }) => {
    const box = await page.locator(selector).first().boundingBox({ timeout: CEILING })
    if (!box) throw new Error(`"${selector}" is not drawn`)
    return box.width
  },
  /* Whether an element is wholly inside the window. */
  inView: async ({ selector }) =>
    page.evaluate((selector) => {
      const box = document.querySelector(selector)?.getBoundingClientRect()
      return !!box && box.width > 0 && box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight + 1 && box.right <= innerWidth + 1
    }, selector),
  shot: async ({ path }) => {
    await page.screenshot({ path })
  },
  /* What went wrong behind the step, and the UI rules it broke (`dev/ui-guard.mjs`, `docs/ui-rules.md`). */
  problems: async () => {
    const broken = globalThis.kehikotUi ? await globalThis.kehikotUi.take(page) : []
    return [...problems.splice(0), ...broken.map((one) => `a UI rule broke: ${one.rule} — ${one.where} — ${one.detail}`)]
  },
  close: async () => {
    await browser.close()
    setTimeout(() => process.exit(0), 10)
  },
}

for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue
  const { id, op, ...said } = JSON.parse(line)
  try {
    const value = await ops[op](said)
    process.stdout.write(`${JSON.stringify({ id, ok: true, value: value ?? null })}\n`)
  } catch (error) {
    process.stdout.write(`${JSON.stringify({ id, ok: false, why: String(error?.message ?? error).slice(0, 2000) })}\n`)
  }
}
