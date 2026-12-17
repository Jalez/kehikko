/* TEMPORARY, this branch only: which part of the host's layering, and which way of hiding a page, takes the wheel. */
import { createServer } from 'node:http'
import { openDriver } from './driver.mjs'

const rest = (ms) => new Promise((done) => setTimeout(done, ms))
const rows = Array.from({ length: 80 }, (_, i) => `<div style="height:24px">row ${i}</div>`).join('')
const module = (kind) => `<!doctype html><html><body style="margin:0;background:#eef">${kind === 'doc' ? rows : `<div id="list" style="height:calc(100vh - 40px);overflow:auto;margin:10px">${rows}</div>`}
<script>window.box = () => document.getElementById('list') ?? document.scrollingElement; window.frames_ = 0; const t = () => { window.frames_++; requestAnimationFrame(t) }; requestAnimationFrame(t)</script></body></html>`
const HIDE = {
  opacity: 'opacity:0;pointer-events:none',
  visibility: 'visibility:hidden;pointer-events:none',
  behind: 'opacity:0;pointer-events:none;z-index:-1',
  away: 'opacity:0;pointer-events:none;AWAY',
  clip: 'opacity:0;pointer-events:none;clip-path:inset(100%)',
}
function host(q, ports) {
  const at = q.get('at') === 'two' ? 'translate(300px, 50px)' : 'translate(40px, 50px)'
  const wrap = (src, style, extra = '') => `<div class="w" ${extra} style="position:absolute;top:0;left:0;overflow:hidden;border-bottom-left-radius:8px;border-bottom-right-radius:8px;transform:${style.includes('AWAY') ? 'translate(-20000px, 50px)' : at};width:400px;height:400px;${style.replace('AWAY', '')}"><iframe src="${src}" style="width:100%;height:100%;border:0"></iframe></div>`
  const own = `http://127.0.0.1:${ports[1]}/${q.get('module')}`
  const other = `http://127.0.0.1:${ports[2]}/${q.get('hidden')}`
  const shape = q.get('shape')
  if (shape === 'bare') return `<!doctype html><body style="margin:0"><iframe src="${own}" style="position:absolute;left:40px;top:50px;width:400px;height:400px;border:0"></iframe></body>`
  const layer = `<div style="pointer-events:none;position:absolute;inset:0">${wrap(own, 'opacity:1;pointer-events:auto')}${q.get('hide') ? wrap(other, HIDE[q.get('hide')], 'inert aria-hidden="true"') : ''}</div>`
  if (shape === 'wrapped') return `<!doctype html><body style="margin:0;height:100vh;position:relative;overflow:hidden">${layer}</body>`
  const over = `<div style="pointer-events:none;position:relative;z-index:1;height:100%"><div style="position:absolute;transform:translate(40px,18px);width:400px;height:432px;pointer-events:none;border:1px solid #999;box-sizing:border-box"><div style="pointer-events:auto;height:32px;background:#ddd">header</div></div></div>`
  return `<!doctype html><body style="margin:0"><div style="display:flex;flex-direction:column;height:100vh;overflow:hidden"><main style="position:relative;min-height:0;flex:1;overflow:auto">${shape === 'host' ? over : ''}${layer}</main></div></body>`
}
const ports = []
for (let n = 0; n < 3; n += 1) {
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://x')
    response.setHeader('content-type', 'text/html; charset=utf-8')
    response.end(n === 0 ? host(url.searchParams, ports) : module(url.pathname.slice(1)))
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  ports.push(server.address().port)
}
const page = await openDriver(process.env.WK_DRIVER, { width: 1000, height: 600 })
console.log(page.system.system)
const own = `http://127.0.0.1:${ports[1]}`
const other = `http://127.0.0.1:${ports[2]}`
const scene = async (q) => {
  await page.open(`http://127.0.0.1:${ports[0]}/?${new URLSearchParams(q)}`)
  await rest(700)
  const out = []
  for (const phased of [true, false]) {
    await page.within(own, () => void (window.box().scrollTop = 0))
    if (q.hide) await page.within(other, () => void (window.box().scrollTop = 0))
    await rest(100)
    const from = page.told.length
    await page.wheel(240, 250, 120, { phased })
    await rest(700)
    const top = await page.within(own, () => window.box().scrollTop)
    const hid = q.hide ? await page.within(other, () => window.box().scrollTop) : 0
    const main = page.told.slice(from).some((one) => one.what === 'scroll' && one.main)
    out.push(`${phased ? 'trackpad' : 'wheel'} own ${top} hidden ${hid}${main ? ' HOST scrolled' : ''}`)
  }
  let raf = ''
  if (q.hide) {
    const a = await page.within(other, () => window.frames_)
    await rest(2000)
    raf = ` | hidden page drew ${(((await page.within(other, () => window.frames_)) - a) / 2).toFixed(0)}/s`
  }
  console.log(`${Object.values(q).join(' ').padEnd(34)} ${out.join(' | ')}${raf}`)
}
for (const shape of ['bare', 'wrapped', 'main', 'host']) for (const kind of ['doc', 'list']) await scene({ shape, module: kind })
for (const hide of Object.keys(HIDE)) for (const kind of ['doc', 'list']) for (const hidden of ['doc', 'list']) await scene({ shape: 'host', module: kind, hidden, hide })
page.close()
process.exit(0)
