/*
 * What a page LEFT ALONE asks of its host: a scratch host (`dev/scratch-host.mjs`) with its stand-in modules, the
 * real page in Chromium on the kehikko that has them, `SETTLE_MS` to arrive, and then `IDLE_MS` in which nobody
 * touches anything. Counted from the host's own record of traffic (`traffic.read`, the Monitor's door): every
 * request the page made of the host in that window, besides the `/host/watch` stream it holds open.
 *
 * Reads happen on change — the host's news on `/host/watch`, a module's own event — and an idle page has none, so
 * it asks close to nothing. Polling storms came back twice after they were fixed (#384, #548), each time as a
 * timer or a reread on news that moved nothing; with CHECK=1 this fails when the page asks more than
 * `MOST_PER_MINUTE` a minute, and names what it asked.
 *
 *
 * Then the storm itself: a module reports its conversation turning (working, then done, then working) every
 * `TURN_MS` for `BUSY_MS`, as the Claude module does while an agent works, and the page's reads of what such a
 * turn does not move — the project's holdings (`/host/epics`) and the parents' view (`/host/orchestrator`) — are
 * counted. With CHECK=1 this fails when there are more than `MOST_REREADS` of them.
 *
 * Browser tests run on bee only (`dev/bee-browser-tests.sh`) and in CI's browser job (`dev/ci/drives.mjs`).
 *
 *     CHECK=1 node dev/idle-page.drive.mjs
 */
import { bootHost, scratch, stop } from './scratch-host.mjs'

const SETTLE_MS = Number(process.env.SETTLE_MS ?? 20_000)
const IDLE_MS = Number(process.env.IDLE_MS ?? 60_000)
/** Then a module whose conversation turns every `TURN_MS` for `BUSY_MS`, as an agent at work does. */
const BUSY_MS = Number(process.env.BUSY_MS ?? 30_000)
const TURN_MS = 3_000
/** What turns of the Inbox that moved no space, no parent and no tree may have the page read again, in all: the first news of each kind heard is read once (about 3 for any number of turns; 33 for 11 turns before). */
export const MOST_REREADS = Number(process.env.MOST_REREADS ?? 3)
/** Requests a minute an idle page may make of its host: a log line batched, a header a module redrew. */
export const MOST_PER_MINUTE = Number(process.env.MOST_PER_MINUTE ?? 4)
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

const pw = await import('playwright-core')
const failures = []
let browser = null
try {
  const url = await bootHost('idle-page', { traffic: true })
  const gamma = scratch.modules.find((one) => one.id === 'kehikot.gamma').port
  const rows = []
  let since = 0
  const read = async () => {
    for (;;) {
      const got = await (await fetch(`http://127.0.0.1:${gamma}/traffic?since=${since}`)).json()
      if (!got.ok) throw new Error(`traffic.read: ${got.why}`)
      rows.push(...got.data.calls)
      since = got.data.calls.length ? got.data.calls.at(-1).seq : got.data.newest
      if (got.data.calls.length < 5000) return
    }
  }
  /* `CHROME_PATH`: a browser of this machine's own, where Playwright's is not the version it wants. */
  browser = await pw.chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, headless: true } : {})
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  /* Nothing is asked of GitHub's release list for the What's new notice: it would go nowhere anyway. */
  await context.route((address) => address.pathname === '/host/releases', (route) => route.fulfill({ status: 503, body: '{}' }))
  const page = await context.newPage()
  page.on('pageerror', (error) => failures.push(`the page threw: ${error.message}`))
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  await sleep(SETTLE_MS)
  await read()
  const from = Date.now()
  await sleep(IDLE_MS)
  await read()
  const until = Date.now()

  const path = (row) => row.path.split('?')[0]
  /* The page's own: received by the host from its page (`caller.kind === 'host'`), under /host/, not the stream it holds. */
  const asked = rows.filter((row) => row.at >= from && row.at <= until && row.side === 'in' && row.caller?.kind === 'host' && path(row).startsWith('/host/') && path(row) !== '/host/watch')
  const made = rows.filter((row) => row.at >= from && row.at <= until && row.side === 'out' && row.by === 'kehikko')
  const by = new Map()
  for (const row of asked) {
    const key = `${row.kind} ${path(row)}${row.reason ? ` (${row.reason})` : ''}`
    by.set(key, (by.get(key) ?? 0) + 1)
  }
  const perMinute = (asked.length * 60_000) / (until - from)
  console.log(`a page left alone for ${Math.round((until - from) / 1000)} s, after ${SETTLE_MS / 1000} s to arrive`)
  console.log(`  the page asked its host ${asked.length} times: ${perMinute.toFixed(1)} a minute (at most ${MOST_PER_MINUTE})`)
  for (const [key, n] of [...by].sort((a, b) => b[1] - a[1])) console.log(`      ${String(n).padStart(3)}  ${key}`)
  console.log(`  the host made ${made.length} calls of its own meanwhile`)
  if (process.env.CHECK === '1' && perMinute > MOST_PER_MINUTE) {
    failures.push(`an idle page asked its host ${perMinute.toFixed(1)} times a minute; at most ${MOST_PER_MINUTE}: ${[...by.keys()].join('; ')}`)
  }

  /* The storm: Alpha's conversation turns, reported as the page reports a module's items. */
  const origin = new URL(url).origin
  const api = `http://127.0.0.1:${scratch.api}`
  const asPage = { origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }
  const { canvases } = await (await fetch(`${api}/host/canvases`, { headers: asPage })).json()
  const project = canvases.find((one) => one.project !== null)?.project
  if (typeof project !== 'number') throw new Error('no kehikko of the scratch project')
  const busyFrom = Date.now()
  let turns = 0
  while (Date.now() - busyFrom < BUSY_MS) {
    const state = turns % 2 === 0 ? 'working' : 'done'
    const items = [{ id: 'conversation-1', state, label: state === 'working' ? 'At work' : 'Finished', session: 'session-1' }]
    const said = await fetch(`${api}/host/inbox/report`, { method: 'POST', headers: asPage, body: JSON.stringify({ project, module: 'kehikot.alpha', name: 'Alpha', items }) })
    if (!said.ok) throw new Error(`reporting a turn: ${said.status} ${await said.text()}`)
    /* SPACES=1: a parent space switched off and on again each turn, as the orchestrator's starts and stops move the spaces. */
    if (process.env.SPACES === '1') {
      const switched = await fetch(`${api}/host/orchestrator/switch`, { method: 'POST', headers: asPage, body: JSON.stringify({ project, space: [], off: turns % 2 === 0 }) })
      if (!switched.ok) throw new Error(`switching the root space: ${switched.status} ${await switched.text()}`)
    }
    turns += 1
    await sleep(TURN_MS)
  }
  await sleep(2_000)
  await read()
  const busyUntil = Date.now()
  const reread = rows.filter((row) => row.at >= busyFrom && row.at <= busyUntil && row.side === 'in' && row.caller?.kind === 'host' && ['/host/epics', '/host/orchestrator'].includes(path(row)))
  const rereadBy = new Map()
  for (const row of reread) rereadBy.set(path(row), (rereadBy.get(path(row)) ?? 0) + 1)
  console.log(`a module's conversation turned ${turns} times in ${Math.round((busyUntil - busyFrom) / 1000)} s`)
  console.log(`  the page read again what no turn moved ${reread.length} times (at most ${MOST_REREADS})`)
  for (const [key, n] of [...rereadBy].sort((a, b) => b[1] - a[1])) console.log(`      ${String(n).padStart(3)}  ${key}`)
  const busy = rows.filter((row) => row.at >= busyFrom && row.at <= busyUntil && row.side === 'in' && row.caller?.kind === 'host' && path(row).startsWith('/host/') && path(row) !== '/host/watch')
  const busyBy = new Map()
  for (const row of busy) busyBy.set(`${row.kind} ${path(row)}`, (busyBy.get(`${row.kind} ${path(row)}`) ?? 0) + 1)
  /* Protocol 2.179.0: the page's own readers, per minute during the burst — each should read only when its topic moved. */
  const minutes = (busyUntil - busyFrom) / 60_000
  for (const read of ['/host/inbox', '/host/notices', '/host/epics', '/host/orchestrator']) {
    const n = busy.filter((row) => path(row) === read).length
    console.log(`  READERS ${read}: ${n} in the burst, ${(n / minutes).toFixed(1)} a minute`)
  }
  console.log(`  everything the page (and this drive's reports) asked meanwhile: ${busy.length}`)
  for (const [key, n] of [...busyBy].sort((a, b) => b[1] - a[1])) console.log(`      ${String(n).padStart(3)}  ${key}`)
  if (process.env.CHECK === '1' && reread.length > MOST_REREADS) {
    failures.push(`${turns} turns of a module's conversation had the page read its holdings and parents ${reread.length} times; at most ${MOST_REREADS}`)
  }
} catch (error) {
  failures.push(`the drive failed: ${error?.stack ?? error}`)
} finally {
  await browser?.close().catch(() => {})
  stop()
}
if (failures.length) {
  console.log('\nFAILED')
  for (const line of failures) console.log(`  ${line}`)
  process.exit(1)
}
console.log('\nthe counts were read from the record of traffic, with the page in Chromium')
