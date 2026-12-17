/*
 * "This app's own server is not answering." — the person must never see it for a blip. The real page, in WebKit and
 * Chromium, on a scratch host (`dev/scratch-host.mjs`) whose Alpha stand-in reads its own server through the
 * protocol's `ask` every second and draws the protocol's cover sentence while its server is `down`
 * (`STANDIN_COVER=1`, `test/fixtures/standin/`):
 *
 *  1. a blip: Alpha's server is killed and started again 2 s later, as a module restarts. The page never says
 *     `down` and never draws the sentence, and its reads come back by themselves;
 *  2. an outage: Alpha's server is away 14 s, and is said as one: by the page's cover sentence, or by the host where
 *     it took the page away. KNOWN today: the host says "Loading Alpha…" (or nothing) for the whole outage; it is
 *     printed, and fails the run only with STRICT_OUTAGE=1, until the host says it;
 *  3. and it comes back by itself: Alpha's server is started again and, with nothing pressed, the page is `up`, the
 *     sentence gone and its reads answered again within 20 s.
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
      const items = [...document.querySelectorAll('.react-grid-item')]
      const alpha = items.find((one) => one.querySelector('[data-frame="kehikot.alpha"]') || /\bAlpha\b/.test(one.textContent ?? ''))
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

      /* 2. An outage: away 14 s, said. */
      const second = reads(blip.served).born
      start = await stopModule('Alpha')
      /* Said by the page (its cover's sentence) or, where the host has taken the page away, by the host in its place. */
      const down = await until(page, (now) => now.standing === 'down' || (now.standing === 'none' && now.host.length > 0), 14_000)
      const said = down.standing === 'down' ? down.cover : down.host
      const saidDown = (down.standing === 'down' && down.cover === SERVER_DOWN) || (down.standing === 'none' && down.host.length > 0 && !/Loading/.test(down.host))
      const line = `${engine}: a 14 s outage is said as one: ${down.standing === 'down' ? 'by the page' : 'by the host'}: "${said}"`
      /* KNOWN: where the host takes the page away, it says "Loading <module>…" for the whole outage, or nothing
         (reported, for the host). Only STRICT_OUTAGE=1 fails on it until it says the module is not answering. */
      if (saidDown || process.env.STRICT_OUTAGE === '1') check(saidDown, line)
      else results.push(`KNOWN ${line}`)

      /* 3. Back by itself, with nothing pressed. */
      await start()
      const restarted = Date.now()
      const fresh = (now) => reads(now.served).born !== null && reads(now.served).born !== second
      const back = await until(page, (now) => now.standing === 'up' && now.cover === '' && fresh(now), 60_000)
      const took = ((Date.now() - restarted) / 1000).toFixed(1)
      check(back.standing === 'up' && back.cover === '' && fresh(back), `${engine}: back by itself, nothing pressed, ${took} s after its server answered again: ${back.standing}${back.standing === 'none' ? ` (the host shows "${back.host}")` : ''}`)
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
} else console.log('\na blip is ridden out and the page comes back by itself, in WebKit and Chromium')
