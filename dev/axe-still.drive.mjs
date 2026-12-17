/*
 * axe's contrast is never read mid-transition (`test/ui/invariants.js`, `watchUi`'s `runAxe`).
 *
 * One small page in WebKit and Chromium, with the real axe-core. While it is watched, the page goes from dark to light
 * as a cold page does (`index.html` paints dark until the host's answer says light): the background changes at once,
 * the button's text colour takes 150 ms, as every `Button`'s does. A frame of that is drawn and the main thread is then
 * held past those 150 ms, as a loaded machine holds it: WebKit's clock then says the transition is over while the
 * styles are still that frame's.
 *  - the settled page is black on white: nothing is found;
 *  - the same page whose settled text is grey on white: found, so the wait hides nothing.
 * The first is what main's focus-reveal run failed on ("project-a" 2.77:1, "Wide" 1.41:1). Prints "all good" when both
 * hold in both engines.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium, webkit } from 'playwright-core'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..')
const checker = readFileSync(join(HOST, 'test/ui/invariants.js'), 'utf8').replace(/^export /gm, '')
const axe = readFileSync(join(HOST, 'node_modules/axe-core/axe.min.js'), 'utf8')

const page = (settled) => `<!doctype html><html lang="en" class="dark"><head><title>still</title><style>
  :root { --ground: #fff; --words: ${settled} }
  .dark { --ground: #000; --words: #e5e5e5 }
  body { margin: 0; font: 12px sans-serif; background: var(--ground) }
  button { color: var(--words); background: none; border: 0; transition: color 150ms }
</style></head><body><main><h1 hidden>still</h1><button id="words">Wide</button></main></body></html>`

/* The theme lands while the page is watched, one frame of the transition is drawn, and the thread is held for 400 ms. */
const DURING = `
  const run = window.axe.run.bind(window.axe)
  window.__reads = 0
  window.axe = { run: (...args) => {
    window.__reads += 1
    return run(...args)
  } }
  setTimeout(() => requestAnimationFrame(() => {
    document.documentElement.classList.remove('dark')
    requestAnimationFrame(() => requestAnimationFrame(() => {
      for (const until = performance.now() + 400; performance.now() < until; );
    }))
  }), 60)`

async function found(engine, settled) {
  const browser = await engine.launch()
  try {
    const tab = await browser.newPage({ viewport: { width: 800, height: 600 } })
    await tab.setContent(page(settled))
    await tab.addScriptTag({ content: axe })
    await tab.addScriptTag({ content: `${DURING}\n${checker}\nwindow.__watched = watchUi(window, () => {})` })
    const all = await tab.evaluate(() => window.__watched.flush())
    return { reads: await tab.evaluate(() => window.__reads), list: all.filter((one) => one.rule === 'axe:color-contrast').map((one) => one.detail) }
  } finally {
    await browser.close()
  }
}

let bad = 0
for (const [name, engine] of [['webkit', webkit], ['chromium', chromium]]) {
  const still = await found(engine, '#000')
  const grey = await found(engine, '#bbb')
  const okA = still.list.length === 0
  const okB = grey.list.length === 1 && grey.list[0].includes('#bbbbbb')
  console.log(`${okA ? 'ok  ' : 'FAIL'} ${name}: a colour in passing is not judged (${still.reads} reads)${okA ? '' : `: ${still.list.join('; ')}`}`)
  console.log(`${okB ? 'ok  ' : 'FAIL'} ${name}: the colour it settles on is (${grey.reads} reads)${okB ? '' : `: ${grey.list.join('; ') || 'nothing found'}`}`)
  if (!okA || !okB) bad += 1
}
console.log(bad ? 'not good' : 'all good')
process.exit(bad ? 1 : 0)
