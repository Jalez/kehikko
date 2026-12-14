import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
const HOST = join(dirname(fileURLToPath(import.meta.url)), '..')
const { createServer } = await import('vite')
const server = await createServer({ root: HOST, configFile: join(HOST, 'vite.config.ts'), logLevel: 'error', server: { host: '127.0.0.1', port: 0 } })
await server.listen()
const origin = `http://127.0.0.1:${server.httpServer.address().port}`
const pw = await import('playwright-core')
for (const kind of ['webkit', 'chromium']) {
  const browser = await pw[kind].launch()
  for (const width of [400, 320, 280]) {
    const page = await browser.newPage({ viewport: { width, height: 420 } })
    await page.goto(`${origin}/dev/visual/header-nav.html?state=deep&theme=light`)
    await page.locator('[data-crumb-current]').waitFor({ timeout: 30000 })
    await page.waitForTimeout(500)
    const dump = await page.evaluate(() => {
      const bar = document.querySelector('[data-testid="bar"]')
      const say = (el, depth) => {
        const r = el.getBoundingClientRect()
        const cs = getComputedStyle(el)
        let s = `${'  '.repeat(depth)}${el.tagName.toLowerCase()} ${(el.getAttribute('class') || '').slice(0, 90)} [${el.getAttribute('aria-label') || el.getAttribute('data-testid') || ''}] x=${Math.round(r.left)} w=${Math.round(r.width)} minw=${cs.minWidth} shrink=${cs.flexShrink}\n`
        if (depth < 3) for (const c of el.children) s += say(c, depth + 1)
        return s
      }
      return say(bar, 0)
    })
    console.log(`=== ${kind} ${width}\n${dump}`)
    await page.close()
  }
  await browser.close()
}
await server.close()
