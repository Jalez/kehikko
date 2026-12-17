/*
 * The git checkouts in the space picker (`src/canvas/SpaceCheckouts.tsx`), on a scratch host
 * (`dev/scratch-host.mjs`) with a real repository, linked worktrees and a stored tracker reading, in
 * WebKit and Chromium. `test/space-checkouts-browser.test.ts` runs it on bee (see "Browser tests run on
 * bee" in CLAUDE.md), where `BROWSERS=chromium` runs one.
 *
 * - The list opens at once with git's answer held back, and no row moves when it comes: not at any width
 *   from 200 to 900 pixels, nor in a low window.
 * - Each space says its own checkout, made here through the page's route; the other ones are one line at the
 *   foot, opened with the keyboard.
 * - Nothing spills out of the list sideways, whatever a branch is called, and nothing in it is a link.
 *
 * `SHOTS=<folder>` keeps pictures; `KEEP_SHOTS=1` then fails the run on purpose once all is well, since
 * bee hands back the pictures of a failed run only.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openAllSpaces } from './bar-controls.mjs'
import { bootHost, scratch } from './scratch-host.mjs'

const BROWSERS = (process.env.BROWSERS ?? 'webkit,chromium').split(',').filter(Boolean)
const SHOTS = process.env.SHOTS ?? null
/* For a machine under load: a ceiling, not a pace. */
const CEILING = 30_000
const pw = await import('playwright-core')
const failures = []
const say = (line) => console.log(line)
const expect = (ok, what) => {
  say(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
  if (!ok) failures.push(what)
}
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))
const git = (cwd, ...args) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe', encoding: 'utf8' })

const LONG = `feat/${'a-name-nobody-meant-to-read-'.repeat(5)}end`
const HOSTILE = 'fix/<b>bold</b>'
const change = (number, headBranch, state) => ({
  ref: `gh#${number}`, tracker: 'github', host: 'github.com', repo: 'a/b', number, kind: 'change', state, title: `Change ${number}`, url: `https://github.com/a/b/pull/${number}`, headBranch, readAt: new Date().toISOString(),
})

const PAGE = await bootHost('kehikko-space-checkouts', {
  env: { KEHIKOT_ONBOARDING: 'off' },
  before: async ({ root }) => {
    const dir = join(root, 'project-a')
    execFileSync('git', ['init', '-q', '-b', 'main', dir])
    writeFileSync(join(dir, '.gitignore'), '.kehikot/\n.claude/\n')
    git(dir, 'add', '.')
    git(dir, 'commit', '-q', '-m', 'first')
    git(dir, 'remote', 'add', 'origin', 'git@github.com:a/b.git')
    const tree = (name, branch) => git(dir, 'worktree', 'add', '-q', '-b', branch, join(dir, '.claude/worktrees', name))
    tree('login', 'feat/login')
    tree('login-2', 'feat/login-errors')
    tree('long', LONG)
    tree('results', 'feat/results')
    tree('hostile', HOSTILE)
    git(dir, 'worktree', 'add', '-q', '--detach', join(root, 'beside'))
    git(dir, 'worktree', 'lock', '--reason', 'kept for a review', join(root, 'beside'))
    for (let i = 0; i < 12; i += 1) tree(`agent-${i}`, `worktree-agent-${i}`)
    const host = join(dir, '.kehikot/host')
    mkdirSync(host, { recursive: true })
    writeFileSync(join(host, 'trackers.json'), JSON.stringify({ version: 1, reading: 'off', sources: [] }))
    const at = new Date().toISOString()
    writeFileSync(
      join(host, 'tracker-reading.json'),
      JSON.stringify({
        version: 1, at, fullAt: at, asked: [], detailed: [], agentAsked: [], agentDetailed: [], notFound: [],
        sources: [],
        rows: [change(12, 'feat/login', 'open'), change(13, 'feat/login-errors', 'merged'), change(14, LONG, 'open'), change(15, 'space/results', 'open')],
      }),
    )
  },
})
const api = `http://127.0.0.1:${scratch.api}`
const headers = { 'content-type': 'application/json', origin: new URL(PAGE).origin, 'sec-fetch-site': 'same-origin' }
const send = async (method, path, body) => {
  const response = await fetch(`${api}${path}`, { method, headers, body: JSON.stringify(body) })
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
  return response.json()
}
const project = (await (await fetch(`${api}/host/canvases`)).json()).projects[0]
/* Every new space says what it provides (protocol 2.159.0): a create without a summary is declined. */
const login = (await send('POST', '/host/spaces', { project: project.id, create: { parent: ['methods'], name: 'Login', summary: 'Signing in to the reader' } })).path
await send('POST', '/host/spaces', { project: project.id, create: { parent: ['methods'], name: 'Copy review', summary: 'Reading the copy once more' } })
for (let i = 1; i <= 30; i += 1) await send('POST', '/host/spaces', { project: project.id, create: { parent: [], name: `Chapter ${i}`, summary: `Chapter ${i} of the book` } })
/* A top-level space's epic record, where a project on the tree of spaces keeps it (protocol 2.136.0):
   `.kehikot/spaces/<id>/modules/host/epic.json`, not the old `.kehikot/host/epics/<slug>.json`. */
const hold = (slug, change) => {
  const file = join(scratch.root, 'project-a/.kehikot/spaces', slug, 'modules/host/epic.json')
  writeFileSync(file, JSON.stringify(change(JSON.parse(readFileSync(file, 'utf8'))), null, 2))
}
hold('methods', (epic) => ({ ...epic, refs: ['gh#14'], partRefs: { [login[1]]: ['gh#12', 'gh#13'] } }))
hold('results', (epic) => ({ ...epic, refs: ['gh#15'] }))
/* Their own, as the page has them made: one each, beside the repository. */
const remote = (url) => git(join(scratch.root, 'project-a'), 'remote', 'set-url', 'origin', url)
for (const space of [['methods'], login, ['results']]) {
  /* gh#15 is opened from this worktree, so it is not there while the worktree is made: a branch that already has a
     change is not taken. The reading is loaded once, so till then the repository is another one's. */
  if (space[0] === 'results') remote('git@github.com:a/not-yet.git')
  const { result } = await send('POST', '/host/spaces/checkout', { project: project.id, space })
  expect(result.outcome === 'made' && result.checkout.folder === join(scratch.root, 'project-a-worktrees.noindex', space.join('--')), `a worktree of ${space.join('/')} is made beside the repository (${JSON.stringify(result)})`)
}
remote('git@github.com:a/b.git')
/* Reads by itself: a git write by the host would show as a changed file of the repository. */
const stamp = () => git(join(scratch.root, 'project-a'), 'worktree', 'list', '--porcelain') + git(join(scratch.root, 'project-a'), 'for-each-ref')
const before = stamp()

async function drive(kind) {
  const browser = await pw[kind].launch()
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, colorScheme: 'dark' })
  await context.addCookies([scratch.cookie])
  const page = await context.newPage()
  page.on('pageerror', (error) => failures.push(`${kind}: the page threw: ${error.message}`))
  /* Git's answer, held until it is let go: what a slow git is to the page. */
  let held = null
  let release = null
  const holdAnswers = () => {
    held = new Promise((done) => (release = done))
  }
  await page.route((address) => address.pathname === '/host/checkouts', async (route) => {
    if (held) await held
    await route.continue().catch(() => undefined)
  })
  holdAnswers()
  await page.goto(PAGE, { waitUntil: 'domcontentloaded' })
  const settle = async () => {
    await page.waitForSelector('[data-tour="space"]', { timeout: CEILING })
    for (let quiet = 0, tries = 0; quiet < 5 && tries < 60; tries += 1) {
      await sleep(400)
      if (await page.locator('[role="dialog"]').count()) {
        quiet = 0
        const away = page.locator('[role="dialog"] [data-primary-later], [role="dialog"] button:has-text("do it myself")')
        if (await away.count()) await away.first().click()
        else await page.keyboard.press('Escape')
      } else quiet += 1
    }
  }
  await settle()
  const shot = async (name) => {
    if (SHOTS) await page.screenshot({ path: join(SHOTS, `${kind}-${name}.png`) })
  }
  const picker = page.locator('[data-space-picker]')
  const openList = async () => {
    await settle()
    await openAllSpaces(page, CEILING)
    /* The list opens at the space the person is in; these rows are Root's, one step up. */
    const up = page.locator('[data-space-picker] [data-space-crumbs] button[data-space-crumb=""]')
    if (await up.count()) await up.click()
    await page.locator('[role="gridcell"][data-space-row]').first().waitFor({ timeout: CEILING })
    await sleep(400)
  }
  const closeList = async () => {
    await page.keyboard.press('Escape')
    await picker.waitFor({ state: 'detached', timeout: CEILING })
  }
  /** Where the list and its rows stand, to a tenth of a pixel. */
  const rects = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('[data-space-filter], [data-sort-switch], [data-space-crumbs], [role="grid"], [role="gridcell"][data-space-row], [data-tour="new-space"]')].map((one) => {
        const at = one.getBoundingClientRect()
        return [one.getAttribute('data-space-row') ?? one.getAttribute('role') ?? one.tagName, Math.round(at.x * 10), Math.round(at.y * 10), Math.round(at.width * 10), Math.round(at.height * 10)].join(' ')
      }),
    )
  const spills = () =>
    page.evaluate(() => {
      const list = document.querySelector('[data-space-picker]')
      const out = []
      if (list.scrollWidth > list.clientWidth + 1) out.push(`the list is ${list.scrollWidth} in ${list.clientWidth}`)
      const edge = list.getBoundingClientRect()
      if (edge.bottom > window.innerHeight + 1) out.push(`the list ends at ${edge.bottom} of ${window.innerHeight}`)
      if (edge.left < -1 || edge.right > window.innerWidth + 1) out.push(`the list is at ${edge.left}–${edge.right} of ${window.innerWidth}`)
      for (const one of list.querySelectorAll('[data-space-checkouts], [data-loose-checkouts] li, [role="grid"], [data-space-crumbs]')) if (one.getBoundingClientRect().right > edge.right + 1) out.push(one.textContent.slice(0, 40))
      return out
    })

  let first = true
  for (const [width, height] of [[900, 800], [640, 700], [400, 700], [280, 640], [200, 640], [900, 360]]) {
    await page.setViewportSize({ width, height })
    if (!first) {
      holdAnswers()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await settle()
    }
    first = false
    await openList()
    expect((await page.locator('[data-space-checkouts], [data-loose-checkouts]').count()) === 0, `${kind} ${width}×${height}: the list is open before git answers`)
    const was = await rects()
    release()
    held = null
    await page.locator('[data-loose-checkouts] button').waitFor({ state: 'attached', timeout: CEILING })
    await sleep(300)
    const now = await rects()
    expect(JSON.stringify(was) === JSON.stringify(now), `${kind} ${width}×${height}: no row moved when the checkouts came${JSON.stringify(was) === JSON.stringify(now) ? '' : ` (${was.filter((one, i) => one !== now[i]).slice(0, 3).join('; ')} → ${now.filter((one, i) => one !== was[i]).slice(0, 3).join('; ')})`}`)
    const said = await spills()
    expect(said.length === 0, `${kind} ${width}×${height}: nothing spills out of the list${said.length ? ` (${said.join('; ')})` : ''}`)
    await shot(`${width}x${height}`)
    /* And the rows that have one, at this width: their names are still there. */
    await page.locator('[data-space-row="results"]').scrollIntoViewIfNeeded()
    await page.locator('[data-space-row="results"]').hover()
    const name = await page.evaluate(() => [...document.querySelectorAll('[data-space-row="results"] button')].find((one) => one.textContent === 'Results')?.getBoundingClientRect().width ?? 0)
    const hovered = await spills()
    expect(name >= 24 && hovered.length === 0, `${kind} ${width}×${height}: a row with a checkout keeps room for its name (${Math.round(name)}${hovered.length ? `; spills: ${hovered.join('; ')}` : ''})`)
    await shot(`${width}x${height}-rows`)
    await closeList()
  }

  await page.setViewportSize({ width: 900, height: 800 })
  await openList()
  const line = async (key) => ((await page.locator(`[data-space-row="${key}"] [data-space-checkouts]`).count()) ? page.locator(`[data-space-row="${key}"] [data-space-checkouts]`).innerText() : null)
  expect((await line('results')) === 'space/results · gh#15 open', `${kind}: a space says its branch and its change (${await line('results')})`)
  expect((await line('methods')) === 'space/methods', `${kind}: and one says its own though a change it holds is checked out elsewhere (${await line('methods')})`)
  /* Into Methods: its children, each saying its own. */
  await page.locator('[data-space-row="methods"] [data-space-into]').click()
  expect((await line(login.join('/'))) === `space/${login.join('--')}`, `${kind}: a sub-space says its own, and not those on its changes’ branches (${await line(login.join('/'))})`)
  expect((await line(`methods/${'copy-review'}`)) === null, `${kind}: a space with none says nothing`)
  await page.locator(`[data-space-row="${login.join('/')}"]`).hover()
  await shot('rows')

  /* The rest, with the keyboard alone: Tab from the list to the line, Enter, Tab into it. */
  await page.locator('[role="grid"]').focus()
  let on = false
  for (let tries = 0; tries < 8 && !on; tries += 1) {
    await page.keyboard.press('Tab')
    on = await page.evaluate(() => Boolean(document.activeElement?.closest('[data-loose-checkouts]')))
  }
  /* WebKit's Tab passes buttons by unless the system says otherwise; Alt+Tab does not. */
  for (let tries = 0; tries < 8 && !on; tries += 1) {
    await page.keyboard.press('Alt+Tab')
    on = await page.evaluate(() => Boolean(document.activeElement?.closest('[data-loose-checkouts]')))
  }
  expect(on, `${kind}: the line at the foot is reached with the keyboard`)
  await page.locator('[data-loose-checkouts] button').focus()
  await page.keyboard.press('Enter')
  const list = page.locator('#loose-checkouts')
  await list.waitFor({ timeout: CEILING })
  const text = await list.innerText()
  expect((await page.locator('[data-loose-checkouts] button').innerText()).includes('Other checkouts (18)'), `${kind}: eighteen are no space’s own (${await page.locator('[data-loose-checkouts] button').innerText()})`)
  expect(text.includes(HOSTILE) && text.includes('locked: kept for a review') && text.includes('outside the project') && text.includes('no branch (at '), `${kind}: each in words, a branch called markup as it is spelled`)
  expect((await page.locator('[data-loose-checkouts] a, [data-loose-checkouts] b, [data-space-checkouts] b').count()) === 0, `${kind}: nothing in it is markup or a link`)
  const fits = await page.evaluate(() => {
    const open = document.querySelector('#loose-checkouts')
    open.scrollIntoView({ block: 'nearest' })
    const at = open.getBoundingClientRect()
    return at.bottom <= window.innerHeight + 1
  })
  expect(fits, `${kind}: the open list is within the window`)
  expect((await spills()).length === 0, `${kind}: nothing spills out of it`)
  await shot('not-in-a-space')
  await closeList()
  /* In a low window the open list scrolls into reach. */
  await page.setViewportSize({ width: 900, height: 360 })
  await openList()
  await page.locator('[data-loose-checkouts] button').click()
  await list.waitFor({ timeout: CEILING })
  await list.locator('li').last().scrollIntoViewIfNeeded()
  expect(await list.locator('li').last().isVisible() && (await spills()).length === 0, `${kind}: and in a low window its last line can be reached`)
  await shot('not-in-a-space-low')
  await closeList()
  await page.setViewportSize({ width: 900, height: 800 })
  /* Opened again: at once, from what was last said. */
  holdAnswers()
  await openList()
  expect((await page.locator('[data-space-checkouts]').count()) > 0, `${kind}: opened again it starts from what was last said`)
  release()
  await browser.close()
}

try {
  for (const kind of BROWSERS) await drive(kind)
  expect(stamp() === before, 'the repository is as it was')
} catch (error) {
  failures.push(String(error?.stack ?? error))
} finally {
  if (failures.length) say(`\n${failures.length} failed:\n${failures.join('\n')}`)
  else say('\nall good')
  if (!failures.length && process.env.KEEP_SHOTS === '1') say('KEEP_SHOTS=1: ending as failed so that the pictures are handed back')
  process.exit(failures.length || process.env.KEEP_SHOTS === '1' ? 1 : 0)
}
