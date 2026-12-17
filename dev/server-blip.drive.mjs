/*
 * "This app's own server is not answering." — the person must never see it for a blip. The real page, in WebKit and
 * Chromium, on a scratch host (`dev/scratch-host.mjs`) whose Alpha stand-in reads its own server through the
 * protocol's `ask` every second and draws the protocol's cover sentence while its server is `down`
 * (`STANDIN_COVER=1`, `test/fixtures/standin/`):
 *
 *  1. a blip: Alpha's server is killed and started again 2 s later, as a module restarts. The page never says
 *     `down` and never draws the sentence, and its reads come back by themselves;
 *  2. an outage: Alpha's server is away 20 s, watched all of it. It is said as one within 13 s, by the page's cover
 *     sentence or by the host's notice, and for as long as it lasts;
 *  3. and it comes back by itself: with nothing pressed, the page reads its server again within 5 s of it answering.
 *
 * With CHECK=1 any of these failing fails the run. Browser tests run on bee only (`dev/bee-browser-tests.sh`).
 *
 *     CHECK=1 node dev/server-blip.drive.mjs
 */
import { bootHost, stop, stopModule } from './scratch-host.mjs'

const pw = await import('playwright-core')
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const SERVER_DOWN = 'This app’s own server is not answering.'

const failures = []
const results = []
const check = (ok, line) => {
  results.push(`${ok ? 'ok  ' : 'FAIL'} ${line}`)
  if (!ok) failures.push(line)
}

/** `born/reads` as the page shows it: which server process answered, and how many reads it has answered. */
const reads = (served) => {
  const [born, n] = String(served).split('/')
  return { born: born || null, n: Number(n) || 0 }
}

const ALPHA = 'iframe[data-frame="kehikot.alpha"], [data-frame="kehikot.alpha"] iframe'

/**
 * What Alpha's page says now: its standing, every standing this load of it was told, the cover's words and its
 * reads answered. The frame is found again on every look: the host redraws a module's page when its process comes
 * back, and a look in between (no frame, or one loading) is `none`.
 */
async function look(page) {
  /* What the host shows in Alpha's container when Alpha's page is not there to say anything. */
  const host = await page
    .evaluate(() => {
      /* By the module's id: the words in the container, its name among them, change while the module is away. */
      const alpha = document.querySelector('[data-body="kehikot.alpha"]')?.closest('.react-grid-item')
      return (alpha?.innerText ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)
    })
    .catch(() => '')
  const none = { standing: 'none', seen: [], cover: '', served: '', host }
  try {
    const frame = await (await page.$(ALPHA))?.contentFrame()
    if (!frame) return none
    const said = await frame.evaluate(() => ({
      standing: document.getElementById('standing')?.textContent ?? 'none',
      seen: [...(window.__standinStandings ?? [])],
      cover: document.getElementById('cover')?.textContent ?? '',
      served: document.getElementById('served')?.textContent ?? '',
    }))
    return { ...said, host }
  } catch {
    return none
  }
}

/**
 * Look every 200 ms until `test` holds or `ms` pass; what it said then, and every standing and cover sentence seen
 * on the way, across the host's redraws.
 */
async function until(page, test, ms) {
  const end = Date.now() + ms
  const standings = new Set()
  const covers = new Set()
  let now = await look(page)
  for (;;) {
    for (const one of now.seen) standings.add(one)
    standings.add(now.standing)
    if (now.cover) covers.add(now.cover)
    if (test(now) || Date.now() >= end) return { ...now, standings: [...standings], covers: [...covers] }
    await sleep(200)
    now = await look(page)
  }
}

/** An outage is held this long; said by the page or the host by `SAID_WITHIN_MS` of it. The page rides out 10 s by design. */
const OUTAGE_MS = 20_000
const SAID_WITHIN_MS = 13_000
/** From the module's server answering again to its page reading it again. */
const BACK_WITHIN_MS = 5_000

/** Whether what a person sees says the module is away: the page's own sentence, or the host's notice. */
const saysAway = (now) => now.cover === SERVER_DOWN || /not (running|answering)|stopped answering/i.test(now.host)

/** Look every 200 ms for `ms`, or until `done`; each change in what a person sees, with when it came. The last look is always there. */
async function watch(page, ms, done = () => false) {
  const began = Date.now()
  const seen = []
  for (;;) {
    const now = { ...(await look(page)), at: Date.now() - began }
    const key = (one) => `${one.standing}|${one.cover}|${one.host}`
    const ended = done(now) || now.at >= ms
    if (!seen.length || key(seen.at(-1)) !== key(now) || ended) seen.push(now)
    if (ended) return seen
    await sleep(200)
  }
}
const told = (one) => `${(one.at / 1000).toFixed(1).padStart(5)} s  page: ${one.standing}${one.cover ? ` "${one.cover}"` : ''}  host: "${one.host}"`

try {
  const url = await bootHost('server-blip', { standin: (id) => (id === 'kehikot.alpha' ? { STANDIN_COVER: '1' } : {}) })
  for (const [engine, kind] of [['webkit', pw.webkit], ['chromium', pw.chromium]]) {
    const browser = await kind.launch(engine === 'chromium' && process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
    try {
      const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage()
      page.on('pageerror', (error) => failures.push(`${engine}: the page threw: ${error.message}`))
      await page.goto(url, { waitUntil: 'domcontentloaded' })
      await page.waitForSelector('.react-grid-item', { timeout: 60_000 })
      await page.waitForSelector(ALPHA, { timeout: 60_000 })
      const ready = await until(page, (now) => reads(now.served).n > 1, 30_000)
      check(reads(ready.served).n > 1 && ready.standing === 'up', `${engine}: Alpha's page reads its own server (${reads(ready.served).n} reads, ${ready.standing})`)

      /* 1. A blip: killed and started again 2 s later. Answered again means answered by the new process. */
      const first = reads(ready.served).born
      let start = await stopModule('Alpha')
      await sleep(2_000)
      await start()
      const blip = await until(page, (now) => reads(now.served).born !== first && reads(now.served).n > 0 && now.standing === 'up', 20_000)
      check(!blip.standings.includes('down') && blip.covers.length === 0, `${engine}: a 2 s restart is ridden out — never down, no sentence (seen: ${blip.standings.join(', ')}${blip.covers.length ? `; said "${blip.covers.join('", "')}"` : ''})`)
      check(reads(blip.served).born !== first, `${engine}: its reads come back by themselves after the blip (answered by the new process: ${reads(blip.served).born !== first})`)

      /* 2. An outage: away the whole of `OUTAGE_MS`, watched all of it, and said as one by `SAID_WITHIN_MS`. */
      const second = reads(blip.served).born
      start = await stopModule('Alpha')
      const away = await watch(page, OUTAGE_MS)
      const said = away.find((one) => saysAway(one))
      const last = away.at(-1)
      check(said !== undefined && said.at <= SAID_WITHIN_MS && saysAway(last), `${engine}: an outage is said within ${SAID_WITHIN_MS / 1000} s, and for as long as it lasts (${said ? `said at ${(said.at / 1000).toFixed(1)} s` : 'never said'})`)
      results.push(...away.map((one) => `       ${engine} away ${told(one)}`))

      /* 3. Back by itself, with nothing pressed, within `BACK_WITHIN_MS` of its server answering. */
      await start()
      const fresh = (now) => now.standing === 'up' && now.cover === '' && reads(now.served).born !== null && reads(now.served).born !== second
      const back = await watch(page, 60_000, fresh)
      const end = back.at(-1)
      check(fresh(end) && end.at <= BACK_WITHIN_MS, `${engine}: back by itself, nothing pressed, within ${BACK_WITHIN_MS / 1000} s of its server answering (${fresh(end) ? `${(end.at / 1000).toFixed(1)} s` : 'not in 60 s'})`)
      results.push(...back.map((one) => `       ${engine} back ${told(one)}`))
    } finally {
      await browser.close()
    }
  }
} catch (error) {
  failures.push(`the drive broke: ${error?.stack ?? error}`)
} finally {
  stop()
}

for (const line of results) console.log(line)
if (failures.length) {
  console.log(`\n${failures.length} failure(s):\n  ${failures.join('\n  ')}`)
  if (process.env.CHECK === '1') process.exit(1)
} else console.log('\na blip is ridden out, an outage is said, and the page comes back by itself, in WebKit and Chromium')
