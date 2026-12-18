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

const ops = {
  goto: async ({ url }) => {
    await page.goto(url, { waitUntil: 'domcontentloaded' })
    /* The bar is drawn once the page has heard from its host; a kehikko with nothing on it has no frames. */
    await page.waitForSelector('[data-crumb-current]:not([disabled])', { timeout: 30_000 })
  },
  click: async (said) => {
    await locate(said).click({ timeout: CEILING })
  },
  fill: async (said) => {
    await locate(said).fill(said.value, { timeout: CEILING })
  },
  text: async (said) => (await locate(said).innerText({ timeout: CEILING })).trim(),
  /* Until the element's text holds `want`; answers the text it had last. */
  until: async ({ selector, want }) => {
    const ok = await page
      .waitForFunction(([selector, want]) => document.querySelector(selector)?.textContent?.includes(want), [selector, want], { timeout: CEILING })
      .then(() => true, () => false)
    const had = await page.locator(selector).first().innerText().catch(() => '')
    if (!ok) throw new Error(`"${selector}" never said "${want}" (it says "${had.trim()}")`)
    return had.trim()
  },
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
    process.stdout.write(`${JSON.stringify({ id, ok: false, why: String(error?.message ?? error).split('\n')[0] })}\n`)
  }
}
