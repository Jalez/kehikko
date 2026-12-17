/* TEMPORARY, this branch only: a turn down at a page's end, then one back — is the lost one the app's or the drive's?
   The host's document is kept from bouncing. `reach` is how the list got to its end: by script, or by the wheel alone. */
import { bootHost, scratch, stop } from '../scratch-host.mjs'
import { openDriver } from './driver.mjs'

const rest = (ms) => new Promise((done) => setTimeout(done, ms))
const ROUNDS = Number(process.env.ROUNDS ?? 80)
const page = await openDriver(process.env.WK_DRIVER, { wheels: process.env.WHEELS === '1' })
const standsAt = () => document.getElementById('list').scrollTop
const toEnd = () => { const box = document.getElementById('list'); box.scrollTop = box.scrollHeight; return box.scrollTop }
const lastOf = () => { const box = document.getElementById('list'); return box.scrollHeight - box.clientHeight }

const url = await bootHost('kehikko-edges', { standin: () => ({ STANDIN_LONG: 'list' }) })
await page.open(url, scratch.cookie)
await rest(8000)
await page.evaluate(() => void (document.documentElement.style.overscrollBehavior = 'none'))
const frames = await page.evaluate(() => [...document.querySelectorAll('[data-frame]')].map((one) => { const box = one.getBoundingClientRect(); return { id: one.dataset.frame, origin: new URL(one.querySelector('iframe').src).origin, x: box.x + box.width / 2, y: box.y + box.height / 2 } }))
const { origin, x, y } = frames.find((one) => one.id === 'kehikot.gamma')

for (const gap of [0, 50, 400]) {
  for (const reach of ['script', 'wheel']) {
    let lost = 0
    let unreached = 0
    const lines = []
    for (let n = 0; n < ROUNDS; n += 1) {
      const end = await page.within(origin, lastOf)
      if (reach === 'script') {
        await page.within(origin, toEnd)
        await rest(60)
      } else {
        for (let tries = 0; tries < 12 && (await page.within(origin, standsAt)) < end; tries += 1) {
          await page.wheel(x, y, 120)
          await rest(300)
        }
        await rest(700)
        if ((await page.within(origin, standsAt)) < end) { unreached += 1; continue }
      }
      const first = page.told.length
      await page.wheel(x, y, 120)
      await rest(gap)
      const from = page.told.length
      const t = Date.now()
      await page.wheel(x, y, -120)
      const took = Date.now() - t
      let at = end
      while (Date.now() - t < took + 900 && !((at = await page.within(origin, standsAt)) < end)) await rest(25)
      if (!(at < end)) {
        lost += 1
        await rest(500)
        const line = (list) => list.map((one) => `${one.what} ${one.main ? 'HOST' : one.origin === origin ? 'own' : 'other'} ${one.node ?? ''}@${Math.round(one.top ?? 0)}+${one.at - t}ms`).slice(0, 16).join(' | ') || 'nothing'
        lines.push(`      round ${n}, the turn took ${took} ms, 500 ms later ${await page.within(origin, standsAt)} of ${end}; first: ${line(page.told.slice(first, from))}; back: ${line(page.told.slice(from))}`)
      } else await rest(250)
    }
    console.log(`gap ${gap}, reached by ${reach}: lost ${lost} of ${ROUNDS - unreached} (${unreached} not reached)`)
    for (const one of lines.slice(0, 5)) console.log(one)
  }
}
page.close()
stop()
process.exit(0)
