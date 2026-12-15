/*
 * menu-no-layout-shift blames the menu, not the page (`test/ui/invariants.js`, `watchUi`).
 *
 * Two small pages in WebKit and Chromium, pressed with the real pointer:
 *  - a press whose menu opens 300 ms later, while something in the header grows 100 ms after the press (a module's
 *    header menus arriving): the menu moved nothing, so nothing is found;
 *  - a press whose menu opens in the header's flow and pushes a button aside: found.
 * The first is the false alarm main went red on (7acef90c, #893): the Inbox button "moved 66px when a menu opened from
 * switch kehikko". Prints "all good" when both hold in both engines.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { chromium, webkit } from 'playwright-core'

const HOST = join(dirname(fileURLToPath(import.meta.url)), '..')
const checker = readFileSync(join(HOST, 'test/ui/invariants.js'), 'utf8').replace(/^export /gm, '')

const PAGE = `<!doctype html><html><body style="margin:0;font:16px sans-serif">
<header style="display:flex;gap:8px;padding:8px"><span id="slot"></span><button id="inbox">Inbox</button></header>
<main style="height:400px"></main>
<footer style="padding:8px"><button id="open">switch kehikko</button></footer>
</body></html>`

// What a press does on each page: the late header change and an overlaid menu, or a menu pushing the header.
const SCENES = {
  unrelated: `document.getElementById('open').addEventListener('pointerdown', () => {
    setTimeout(() => { const s = document.getElementById('slot'); s.textContent = 'Module menu'; s.style.display = 'inline-block'; s.style.width = '66px' }, 100)
    setTimeout(() => { const m = document.createElement('div'); m.setAttribute('role', 'menu'); m.textContent = 'A kehikko'; m.style.cssText = 'position:fixed;bottom:48px;left:8px;background:#fff'; document.body.append(m) }, 300)
  })`,
  pushes: `document.getElementById('open').addEventListener('pointerdown', () => {
    const m = document.createElement('div'); m.setAttribute('role', 'menu'); m.textContent = 'A menu in the flow'; m.style.width = '120px'
    document.querySelector('header').prepend(m)
  })`,
}

async function found(engine, scene) {
  const browser = await engine.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
    await page.setContent(PAGE)
    await page.addScriptTag({ content: `${checker}\nwindow.__found = []; watchUi(window, (list) => window.__found.push(...list));\n${SCENES[scene]}` })
    await page.waitForTimeout(800)
    const box = await page.locator('#open').boundingBox()
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await page.waitForFunction(() => document.querySelector('[role="menu"]'))
    await page.waitForTimeout(2500)
    return (await page.evaluate(() => window.__found)).filter((one) => one.rule === 'menu-no-layout-shift')
  } finally {
    await browser.close()
  }
}

let bad = 0
for (const [name, engine] of [['webkit', webkit], ['chromium', chromium]]) {
  const unrelated = await found(engine, 'unrelated')
  const pushes = await found(engine, 'pushes')
  const okA = unrelated.length === 0
  const okB = pushes.length > 0
  console.log(`${okA ? 'ok  ' : 'FAIL'} ${name}: a header change before the menu opened is not the menu's${okA ? '' : ` (${unrelated.map((one) => one.detail).join('; ')})`}`)
  console.log(`${okB ? 'ok  ' : 'FAIL'} ${name}: a menu that pushes the header is found`)
  if (!okA || !okB) bad += 1
}
console.log(bad ? 'not good' : 'all good')
process.exit(bad ? 1 : 0)
