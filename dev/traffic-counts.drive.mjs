/*
 * How many calls the host makes and receives while pages are open, read from its own record of
 * traffic (`traffic.read`, the Monitor's door) on a scratch host (`dev/scratch-host.mjs`): three
 * stand-in modules, each a checkout with a scratch remote, and PAGES pages in Chromium for
 * DURATION_MS. Nothing of the person's machine is touched: HOME and every `KEHIKOT_*` location are
 * scratch, the official list is off, every GitHub remote is rewritten to a local bare repository
 * (`url.<scratch>.insteadOf` in the scratch HOME's git config) and https goes to a proxy that is
 * not there, so nothing leaves this computer.
 *
 *     node dev/traffic-counts.drive.mjs                       # 2 pages, 2 minutes, the tables
 *     PAGES=1 DURATION_MS=20000 CHECK=1 node dev/traffic-counts.drive.mjs   # what the test runs, on bee
 *     MARKDOWN=1 node dev/traffic-counts.drive.mjs            # the tables as Markdown
 *
 * Before the count, one page is opened and closed, so what is counted is pages loading on a host
 * that has been used.
 *
 * With CHECK=1 it fails when a page load asks one of the host's page endpoints more than once (or
 * more than the `LOAD_ONCE` allowance, with its reason), when a module's manifest is fetched for the
 * page's own reports, or when the automatic update check runs `git fetch`.
 *
 * Then (MENUS=1, which CHECK=1 implies) it opens and closes the bar's menus one after another — the
 * modules menu, its My modules section, Updates — and counts, for each, the manifests the host
 * fetched and the page's `/host/modules` reads. Opening a menu is not a press: it reads what the host
 * keeps, so with CHECK=1 a menu that makes the host fetch any manifest fails. Monitor once saw a
 * burst of 29 fetches of every manifest in 5.5 s on the real app, "the page reads the modules".
 *
 * One stand-in (Beta, `STANDIN_READS`) reads as a module showing steps and spaces does — again on every
 * change of what the host says it keeps, never on a timer — and says an agent's activity every second. With
 * CHECK=1 the run fails on any read the host answered the same more than `REPEATS_MOST` times within a
 * minute (`server/base/repeats.ts`, the "repeated read:" lines of the host's log): news told when nothing
 * changed, or anybody polling, cannot come back without this failing (#384, #548). And a page never reads
 * back the Inbox its own report was answered with: past the loads, `GET /host/inbox` is asked at most once
 * per report for each OTHER page (`refresh` in `src/canvas/useInbox.ts`), so with one page never.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { bootHost, HOST, scratch, stop } from './scratch-host.mjs'

const pw = await import('playwright-core')
const PAGES = Number(process.env.PAGES ?? 2)
const DURATION_MS = Number(process.env.DURATION_MS ?? 120_000)
const CHECK = process.env.CHECK === '1'
const MARKDOWN = process.env.MARKDOWN === '1'
const MENUS = CHECK || process.env.MENUS === '1'
/* How long each menu is held open, and how long after closing it is still counted. */
const MENU_OPEN_MS = Number(process.env.MENU_OPEN_MS ?? 3_000)
const MENU_AFTER_MS = Number(process.env.MENU_AFTER_MS ?? 2_000)
/* What a page load is: the first this many ms after a page is opened. */
const LOAD_MS = Number(process.env.LOAD_MS ?? 15_000)
/* The pages are opened this far apart. */
const PAGE_GAP_MS = 3_000
/* When the reading stand-in's agent starts saying what it does, after its page connects: past the LAST
   page's load, so one page's agent is not news counted in another page's load. A second is allowed for
   each page's own opening. */
const AGENT_AFTER_MS = LOAD_MS + (PAGES - 1) * (PAGE_GAP_MS + 1_000) + 1_000
const MANIFEST = '/.well-known/kehikot-module.json'

/* What a load may ask, per page: once each, or `most` with the reason. */
const LOAD_ONCE = [
  ['GET', '/host/health'],
  ['GET', '/host/modules'],
  ['GET', '/host/settings'],
  ['GET', '/host/onboarding'],
  ['GET', '/host/whats-new'],
  ['GET', '/host/canvases'],
  ['GET', '/host/watch'],
  ['POST', '/host/open'],
  ['POST', '/host/headers'],
  ['GET', '/host/inbox', 2, 'one per project, and the scratch host has two'],
]

const failures = []
const say = (line) => console.log(line)

/* ------------------------------------------------------------------ scratch git */

/** A checkout for each stand-in, with a bare `origin`, so an update check has repositories to ask. */
function scratchGit(root, names) {
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe', env: { ...process.env, HOME: join(root, 'home'), GIT_TERMINAL_PROMPT: '0' } })
  const remotes = join(root, 'remotes')
  mkdirSync(remotes, { recursive: true })
  /* The host's own checkout's remote (GitHub) points at a bare copy of it here, by its own objects. */
  mkdirSync(join(remotes, 'Jalez'), { recursive: true })
  execFileSync('git', ['clone', '--quiet', '--bare', '--shared', HOST, join(remotes, 'Jalez/kehikko.git')], { stdio: 'pipe' })
  writeFileSync(
    join(root, 'home/.gitconfig'),
    [
      '[user]', '\tname = Scratch', '\temail = scratch@example.invalid',
      `[url "file://${remotes}/"]`, '\tinsteadOf = git@github.com:', '\tinsteadOf = https://github.com/', '\tinsteadOf = ssh://git@github.com/',
      '',
    ].join('\n'),
  )
  const dirs = {}
  for (const name of names) {
    const bare = join(remotes, `${name}.git`)
    const dir = join(root, 'checkouts', name)
    mkdirSync(dir, { recursive: true })
    git(remotes, 'init', '--quiet', '--bare', '-b', 'main', bare)
    git(dir, 'init', '--quiet', '-b', 'main')
    writeFileSync(join(dir, 'README.md'), `${name}\n`)
    git(dir, 'add', '.')
    git(dir, 'commit', '--quiet', '-m', 'first')
    git(dir, 'remote', 'add', 'origin', bare)
    git(dir, 'push', '--quiet', '-u', 'origin', 'main')
    dirs[name] = dir
  }
  return dirs
}

/* ------------------------------------------------------------------ reading the record */

let since = 0
const rows = []
async function readRecord(gammaPort) {
  for (;;) {
    const response = await fetch(`http://127.0.0.1:${gammaPort}/traffic?since=${since}`)
    const read = await response.json()
    if (!read.ok) throw new Error(`traffic.read: ${read.why}`)
    if (read.data.gap) failures.push(`the record dropped rows between ${since} and ${read.data.oldest}`)
    rows.push(...read.data.calls)
    since = read.data.calls.length ? read.data.calls[read.data.calls.length - 1].seq : read.data.newest
    if (read.data.calls.length < 5000) return
  }
}

/* ------------------------------------------------------------------ tables */

const count = (list, key) => {
  const out = new Map()
  for (const one of list) out.set(key(one), (out.get(key(one)) ?? 0) + 1)
  return [...out.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
}
function table(title, head, body) {
  say('')
  if (MARKDOWN) {
    say(`**${title}**`)
    say('')
    say(`| ${head.join(' | ')} |`)
    say(`|${head.map((_, i) => (i === 0 ? ' --- ' : ' ---: ')).join('|')}|`)
    for (const row of body) say(`| ${row.join(' | ')} |`)
  } else {
    say(title)
    const widths = head.map((h, i) => Math.max(h.length, ...body.map((row) => String(row[i]).length)))
    say(`  ${head.map((h, i) => h.padEnd(widths[i])).join('  ')}`)
    for (const row of body) say(`  ${row.map((cell, i) => (i === 0 ? String(cell).padEnd(widths[i]) : String(cell).padStart(widths[i]))).join('  ')}`)
  }
}
const route = (row) => `${row.kind} ${row.path.split('?')[0]}${row.path.includes('fetch=1') ? '?fetch=1' : ''}${row.path.includes('fresh=1') ? '?fresh=1' : ''}`

/* ------------------------------------------------------------------ run */

let browser
try {
  /* Nothing over https leaves this computer: it goes to a proxy that is not there. The host watches for reads
     answered the same again and again only when told to (`server/base/repeats.ts`). */
  const page = await bootHost('traffic-counts', {
    traffic: true,
    /* `AT_WORK=4`: Beta says four conversations at work instead of one. */
    standin: (id) => (id === 'kehikot.beta' ? { STANDIN_READS: process.env.AT_WORK ?? '1', STANDIN_AGENT_AFTER_MS: String(AGENT_AFTER_MS) } : {}),
    env: { HTTPS_PROXY: 'http://127.0.0.1:9', https_proxy: 'http://127.0.0.1:9', NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', KEHIKOT_WATCH_REPEATS: '1' },
  })
  const dirs = scratchGit(scratch.root, scratch.modules.map((one) => one.name))
  /* The stand-ins are checkouts now: registered with their folders, kept, so nothing restarts them. */
  for (const one of scratch.modules) {
    writeFileSync(join(scratch.root, `modules/${one.id}.json`), JSON.stringify({ url: `http://127.0.0.1:${one.port}`, keep: true, dir: dirs[one.name] }))
  }
  const gamma = scratch.modules.find((one) => one.id === 'kehikot.gamma').port

  browser = await pw.chromium.launch()
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } })
  await context.addCookies([scratch.cookie])
  /* Nothing is asked of GitHub's release list for the What's new notice: it would go nowhere anyway. */
  await context.route((url) => url.pathname === '/host/releases', (r) => r.fulfill({ status: 503, body: '{}' }))
  context.on('page', (one) => one.on('pageerror', (error) => failures.push(`the page threw: ${error.message}`)))

  /* A host that has been used: a page opened, and closed. */
  {
    const first = await context.newPage()
    const errors = []
    first.on('console', (one) => one.type() === 'error' && errors.push(one.text()))
    first.on('requestfailed', (one) => errors.push(`${one.method()} ${one.url()}: ${one.failure()?.errorText}`))
    await first.goto(page, { waitUntil: 'domcontentloaded' })
    await first.waitForSelector('[data-frame]', { state: 'attached', timeout: 30_000 }).catch(async (error) => {
      /* No frame on the first page has been seen once, unexplained: what there was instead. */
      const within = (read) => Promise.race([read.catch((why) => `could not be read: ${why.message}`), new Promise((done) => setTimeout(() => done('did not answer in 5 s'), 5_000))])
      const drawn = await within(first.evaluate(() => new Promise((done) => {
        const at = performance.now()
        const say = (painted) => done(`${painted}; switch ${document.querySelector('[data-switch]')?.getAttribute('data-switch')}; "${document.body.innerText.slice(0, 600)}"`)
        requestAnimationFrame(() => say(`a frame was painted after ${Math.round(performance.now() - at)} ms`))
        setTimeout(() => say('no frame was painted in 3 s'), 3_000)
      })))
      const modules = await within(fetch(`http://127.0.0.1:${scratch.api}/host/modules`).then((one) => one.json()).then((got) => JSON.stringify(got.presences.map((one) => [one.id, one.condition, one.line])) + JSON.stringify(got.sweep)))
      throw new Error(`${error.message}; the page: ${drawn}; the modules: ${modules}; errors: ${errors.join(' | ') || 'none'}`)
    })
    await first.close()
    await new Promise((done) => setTimeout(done, 2_000))
  }

  await readRecord(gamma)
  rows.length = 0
  const opened = []
  const startAt = Date.now()
  for (let n = 0; n < PAGES; n += 1) {
    const one = await context.newPage()
    opened.push(Date.now())
    await one.goto(page, { waitUntil: 'domcontentloaded' })
    if (n + 1 < PAGES) await one.waitForTimeout(PAGE_GAP_MS)
  }
  say(`${PAGES} page(s) open on a scratch host with 3 stand-in modules; counting for ${Math.round(DURATION_MS / 1000)} s`)
  while (Date.now() - startAt < DURATION_MS) {
    await new Promise((done) => setTimeout(done, Math.min(5_000, DURATION_MS - (Date.now() - startAt))))
    await readRecord(gamma)
  }
  await readRecord(gamma)
  const counted = rows.filter((row) => row.at >= startAt)

  const fromPage = counted.filter((row) => row.side === 'in' && row.by === 'kehikko' && row.via === 'page')
  const inLoad = (row) => opened.some((at) => row.at >= at && row.at < at + LOAD_MS)
  const loads = fromPage.filter(inLoad)
  const hostOut = counted.filter((row) => row.side === 'out' && row.by === 'kehikko')
  const manifests = hostOut.filter((row) => row.path === MANIFEST)

  say(`\n${counted.length} rows in ${Math.round(DURATION_MS / 1000)} s: ${fromPage.length} asked by the page, ${hostOut.length} made by the host (${manifests.length} manifests)`)

  table(
    `The page's requests (all ${Math.round(DURATION_MS / 1000)} s, and in the first ${LOAD_MS / 1000} s of each of the ${PAGES} loads)`,
    ['request', 'total', 'in loads'],
    count(fromPage, route).map(([key, n]) => [key, n, loads.filter((row) => route(row) === key).length]),
  )
  table(
    'Manifests fetched by the host, by reason',
    ['reason', 'fetches'],
    count(manifests, (row) => row.reason ?? 'no reason given'),
  )
  table(
    "The host's other calls out",
    ['call', 'reason', 'n'],
    count(hostOut.filter((row) => row.path !== MANIFEST), (row) => `${row.kind} ${row.host}${row.path.split('?')[0]}\u0000${row.reason ?? 'no reason given'}`).map(([key, n]) => [...key.split('\u0000'), n]),
  )
  table('Every row, by reason', ['reason', 'rows'], count(counted, (row) => `${row.side} · ${row.reason ?? 'no reason given'}`))
  table(
    "The reading stand-in's calls (Beta: reads again on news, says an agent's activity every second)",
    ['call', 'n'],
    count(counted.filter((row) => row.side === 'in' && row.by === 'kehikot.beta'), (row) => `${row.kind} ${row.path.split('?')[0]} ${row.reason ?? ''}`),
  )
  /* What the host's watch said: reads answered the same too often, whoever asked (`server/base/repeats.ts`). */
  const repeated = readFileSync(join(scratch.root, 'api.log'), 'utf8').split('\n').filter((line) => line.includes('repeated read:'))
  table('Reads answered the same too often (the host log)', ['line'], repeated.map((line) => [line.trim()]))
  const repeats = count(loads, route).filter(([, n]) => n > PAGES)
  table(`Repeats within the loads (more than once per page)`, ['request', 'in loads', 'per page'], repeats.map(([key, n]) => [key, n, (n / PAGES).toFixed(1)]))

  if (CHECK) {
    for (const [kind, path, most = 1, why] of LOAD_ONCE) {
      const n = loads.filter((row) => row.kind === kind && row.path.split('?')[0] === path).length
      const allowed = most * PAGES
      if (n > allowed) failures.push(`${kind} ${path} was asked ${n} times in ${PAGES} page load(s); at most ${allowed}${why ? ` (${why})` : ''}`)
      else say(`  ok   ${kind} ${path}: ${n} in ${PAGES} load(s)${why ? ` — at most ${most} each: ${why}` : ''}`)
    }
    const forReports = manifests.filter((row) => row.reason === 'the page says what it has open' || row.reason === 'the page waits for news')
    if (forReports.length > 0) failures.push(`${forReports.length} manifest fetches were made for the page's own reports (/host/open, /host/watch); they read the cache`)
    else say('  ok   no manifest fetched for /host/open or /host/watch')
    if (repeated.length > 0) failures.push(`${repeated.length} read(s) were answered the same again and again:\n    ${repeated.map((line) => line.trim()).join('\n    ')}`)
    else say('  ok   no read answered the same too often')
    /* Past the loads only the agent's reports change the Inbox: each is news to every other page, never to
       the page that posted it, which has the record in the answer. */
    const after = fromPage.filter((row) => !inLoad(row))
    const reported = after.filter((row) => row.kind === 'POST' && row.path === '/host/inbox/report').length
    const readBack = after.filter((row) => row.kind === 'GET' && row.path.split('?')[0] === '/host/inbox').length
    if (readBack > reported * (PAGES - 1)) failures.push(`GET /host/inbox was asked ${readBack} times past the loads for ${reported} report(s) with ${PAGES} page(s) open; at most ${reported * (PAGES - 1)}: a page read back the record its own report was answered with`)
    else say(`  ok   GET /host/inbox past the loads: ${readBack} for ${reported} report(s), none read back by the page that posted`)
    const fetched = hostOut.filter((row) => row.kind === 'git fetch')
    if (fetched.length > 0) failures.push(`the automatic update check ran git fetch ${fetched.length} time(s); it compares with ls-remote`)
    else say('  ok   no git fetch on the automatic update check')
  }

  if (MENUS) {
    /* One page, the menus opened on it one after another, each counted on its own. */
    const one = (await context.pages()).at(-1)
    await one.waitForSelector('[data-frame]', { state: 'attached', timeout: 30_000 })
    await one.waitForTimeout(2_000)
    const menus = [
      ['the modules menu', async () => one.getByRole('button', { name: 'Kehikko modules' }).click()],
      ['My modules', async () => {
        await one.getByRole('button', { name: 'Kehikko modules' }).click()
        await one.locator('section[aria-label="My modules"]').scrollIntoViewIfNeeded({ timeout: 5_000 }).catch(() => {})
      }],
      ['Updates', async () => one.locator('[data-testid="updates-indicator"]').click()],
      ['the modules menu, again', async () => one.getByRole('button', { name: 'Kehikko modules' }).click()],
    ]
    const counts = []
    for (const [name, open] of menus) {
      await readRecord(gamma)
      const from = Date.now()
      await open()
      await one.waitForTimeout(MENU_OPEN_MS)
      await one.keyboard.press('Escape')
      await one.waitForTimeout(MENU_AFTER_MS)
      await readRecord(gamma)
      const held = rows.filter((row) => row.at >= from)
      const fetched = held.filter((row) => row.side === 'out' && row.by === 'kehikko' && row.path === MANIFEST)
      const reads = held.filter((row) => row.side === 'in' && row.by === 'kehikko' && row.via === 'page' && row.path.split('?')[0] === '/host/modules')
      const fresh = reads.filter((row) => row.path.includes('fresh=1'))
      counts.push([name, fetched.length, reads.length, fresh.length])
      if (CHECK && fetched.length > 0) failures.push(`opening ${name} made the host fetch ${fetched.length} manifest(s) (${count(fetched, (row) => row.reason ?? 'no reason given').map(([why, n]) => `${n} for "${why}"`).join(', ')}); opening a menu is not a press and reads what the host keeps`)
      else if (CHECK) say(`  ok   opening ${name}: no manifest fetched`)
    }
    table(`The menus, each open ${MENU_OPEN_MS / 1000} s and counted ${MENU_AFTER_MS / 1000} s after it closed`, ['menu', 'manifests fetched', '/host/modules reads', 'of them fresh'], counts)
  }
} catch (error) {
  failures.push(`the drive failed: ${error?.stack ?? error}`)
} finally {
  await browser?.close().catch(() => {})
  stop()
}

if (failures.length) {
  say('\nFAILED')
  for (const line of failures) say(`  ${line}`)
  process.exit(1)
}
say('\nthe counts were read from the record of traffic')
