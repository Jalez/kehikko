/* TEMPORARY, this branch only: a turn down at a page's end, then one back — how often is the second lost, and to whom? */
import { createServer } from 'node:http'
import { bootHost, scratch, stop } from '../scratch-host.mjs'
import { openDriver } from './driver.mjs'

const rest = (ms) => new Promise((done) => setTimeout(done, ms))
const ROUNDS = Number(process.env.ROUNDS ?? 40)
const rows = Array.from({ length: 60 }, (_, i) => `<div style="height:24px">row ${i}</div>`).join('')
const list = `<!doctype html><body style="margin:0"><div id="list" style="position:fixed;inset:0;overflow:auto">${rows}</div></body>`
const serve = (html) => new Promise((done) => { const s = createServer((_, r) => { r.setHeader('content-type', 'text/html'); r.end(html()) }); s.listen(0, '127.0.0.1', () => done(`http://127.0.0.1:${s.address().port}`)) })
const inner = await serve(() => list)
let css = ''
const outer = await serve(() => `<!doctype html><style>${css}</style><body style="margin:0"><iframe src="${inner}/" style="position:absolute;left:100px;top:100px;width:600px;height:400px;border:0"></iframe></body>`)

const page = await openDriver(process.env.WK_DRIVER)
console.log(page.system.system)
const standsAt = () => document.getElementById('list').scrollTop
const toEnd = () => { const box = document.getElementById('list'); box.scrollTop = box.scrollHeight; return box.scrollTop }

async function rounds(label, origin, x, y) {
  for (const phased of [true]) {
    for (const gap of [0, 50]) {
      let lost = 0
      const began = page.told.length
      const said = []
      for (let n = 0; n < ROUNDS; n += 1) {
        const end = await page.within(origin, toEnd)
        await rest(60)
        const first = page.told.length
        await page.wheel(x, y, 120, { phased })
        await rest(gap)
        const before = await page.within(origin, standsAt)
        const from = page.told.length
        const t = Date.now()
        await page.wheel(x, y, -120, { phased })
        let at = before
        while (Date.now() - t < 900 && !((at = await page.within(origin, standsAt)) < end)) await rest(25)
        if (!(at < end)) {
          lost += 1
          await rest(1000)
          const later = await page.within(origin, standsAt)
          await page.wheel(x, y, -120, { phased })
          await rest(500)
          const third = await page.within(origin, standsAt)
          const line = (list) => list.filter((one) => one.what === 'scroll').map((one) => `${one.main ? 'HOST' : one.origin === origin ? 'own' : 'other'} ${one.node}@${Math.round(one.top)}+${one.at - t}ms`).slice(0, 12).join(' ') || 'none'
          said.push(`      end ${end}, before the turn back ${before}, 1 s later ${later}, after a third turn ${third}; first turn: ${line(page.told.slice(first, from))}; turn back: ${line(page.told.slice(from))}`)
        } else await rest(250)
      }
      const bounce = Math.max(0, ...page.told.slice(began).filter((one) => one.what === 'scroll' && one.main).map((one) => Math.abs(one.top)))
      console.log(`${label} (host document bounced up to ${bounce} px) ${phased ? 'trackpad' : 'wheel'} gap ${gap}: lost ${lost} of ${ROUNDS}`)
      for (const one of said.slice(0, 4)) console.log(one)
    }
  }
}

for (const on of ['nothing', 'body', 'html']) {
  css = on === 'nothing' ? '' : `${on} { overscroll-behavior: none }`
  await page.open(`${outer}/?${on}`)
  await rest(1000)
  await rounds(`bare page, overscroll-behavior on ${on}`, inner, 400, 300)
}
const url = await bootHost('kehikko-edges', { standin: () => ({ STANDIN_LONG: 'list' }) })
await page.open(url, scratch.cookie)
await rest(8000)
for (const on of ['as it is', 'html']) {
if (on === 'html') await page.evaluate(() => void (document.documentElement.style.overscrollBehavior = 'none'))
await rest(300)
const frames = await page.evaluate(() => [...document.querySelectorAll('[data-frame]')].map((one) => { const box = one.getBoundingClientRect(); return { id: one.dataset.frame, origin: new URL(one.querySelector('iframe').src).origin, x: box.x + box.width / 2, y: box.y + box.height / 2 } }))
for (const one of frames.filter((two) => two.id !== 'kehikot.beta')) await rounds(`${one.id}, ${on}`, one.origin, one.x, one.y)
}
page.close()
stop()
process.exit(0)
