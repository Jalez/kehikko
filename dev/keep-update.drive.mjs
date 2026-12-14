/*
 * A module set to stay running, updated while it runs, then the host relaunched — on a scratch host
 * running the REAL host code (`server/server.ts`) and a real bundle installed from a fake GitHub. The
 * soak beside the lifecycle model (`test/lifecycle/model.ts`): the model walks every state,
 * this walks the one that stranded a Terminal, with real processes.
 *
 *   1. v1.0.0 is installed (an unpacked bundle), registered with `keep: true`, started and answering;
 *   2. v1.1.0 is published, and the person presses Update while it runs: kept, it is not stopped,
 *      and so the folders are NOT swapped under it (`ReleaseWaits.hold`): it runs on from its own
 *      folder, and the release waits for its next restart. (Before the hold, the swap moved the
 *      install to `installed/.previous/<id>` and the process followed the rename: the Terminal.)
 *   3. the host is relaunched (`relaunchHost`): the module runs on, and the new host holds none of it;
 *   4. the Updates row is read as the page reads it (`moduleRow` over the host's `/host/updates` and
 *      the outcome of the last press, as `outcomeOf`/`restartOutcome` keep it, and
 *      `rowShows`/`rowPresses`, the functions the row draws from), and each offered press is pressed,
 *      round after round, until the module runs the installed version from its own folder.
 *
 * It must end there. A round where the module is not healthy and nothing is offered, or where every
 * offered press is refused, is the dead end, and fails the drive.
 *
 * Nothing leaves this machine: every `KEHIKOT_*` location and `HOME` is a scratch directory, every
 * `https://` request goes to the fake GitHub below, and git reads a local repository. Run with bun, so
 * the page's own TypeScript can be imported.
 *
 *     bun dev/keep-update.drive.mjs           # prints what happened
 *     CHECK=1 bun dev/keep-update.drive.mjs   # what `bun test` runs: fails when the row did not end healthy
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { MANIFEST_KIND, PROTOCOL, WELL_KNOWN, manifestSchema } from 'kehikot-module-protocol'
import { bundleArchiveName, bundleRunScript, checksumLine, readBundleInfo, sha256, unpackBundle, writeTarGz } from 'kehikot-module-protocol/bundle'

import { moduleRow, rowPresses, rowShows } from '../src/host/updateModel.ts'
import { outcomeOf, restartOutcome, toldOf } from '../src/host/updatesEngine.ts'
import { bundleServe } from './fixtures/bundle-serve.mjs'
import { bootHost, freePort, HOST, owns, relaunchHost, scratch, stop } from './scratch-host.mjs'

const ID = 'kehikot.sample'
const REPO = 'Jalez/kehikko-sample'
const text = (value) => new TextEncoder().encode(value)
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

function bundleOf(version, serve) {
  const base = { id: ID, version, commit: version.replaceAll('.', '').padEnd(40, 'a'), entry: 'serve.ts' }
  const files = [
    { path: 'serve.ts', data: text(serve) },
    { path: 'run.sh', data: text(bundleRunScript(base)), executable: true },
  ]
  const info = {
    format: 'kehikot.bundle', formatVersion: 1, ...base, protocol: '2.102.0', builtAt: '2026-12-14T00:00:00.000Z', bun: '1.4.0', platforms: null, native: [],
    files: Object.fromEntries(files.map((file) => [file.path, { sha256: sha256(file.data), size: file.data.length, ...(file.executable ? { executable: true } : {}) }])),
  }
  return writeTarGz([...files, { path: 'bundle.json', data: text(JSON.stringify(info)) }])
}

const manifest = (version) =>
  manifestSchema.parse({
    kind: MANIFEST_KIND, protocol: PROTOCOL, id: ID, name: 'Sample', version, dataVersion: 1, summary: 'A sample module that is kept running.', tags: [],
    guidance: 'A sample.', entry: '/app', modes: [{ id: 'sample', label: 'Sample', scope: 'epic' }],
    extensions: { emits: [], consumes: [] }, reacts: [], partless: 'A sample: it holds nothing of a part.',
    declares: { protocol: `>=${PROTOCOL} <${PROTOCOL + 1}`, uses: [], storage: true, prompt: false }, health: '/healthz',
  })

/** The working folder of the process listening on `port`, or null. Read-only (`lsof`). */
function cwdOnPort(port) {
  try {
    const pid = execFileSync('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).trim().split('\n')[0]
    if (!pid) return null
    const out = execFileSync('lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn'], { encoding: 'utf8' })
    return out.split('\n').find((line) => line.startsWith('n'))?.slice(1) ?? null
  } catch {
    return null
  }
}

export async function keepUpdateDrive({ check = false } = {}) {
  const failures = []
  const expect = (ok, what) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`)
    if (!ok) failures.push(what)
  }
  const dir = owns(realpathSync(mkdtempSync(join(tmpdir(), 'keep-update-'))))
  let github = null
  try {
    const releases = { 'v1.0.0': bundleOf('1.0.0', bundleServe(manifest('1.0.0'))), 'v1.1.0': bundleOf('1.1.0', bundleServe(manifest('1.1.0'))) }
    github = createServer((request, response) => {
      const download = /^\/github\.com\/Jalez\/kehikko-sample\/releases\/download\/(v[\d.]+)\/(.+)$/.exec(request.url)
      if (download) {
        const archive = releases[download[1]]
        const name = bundleArchiveName(ID, download[1].slice(1))
        if (archive && download[2] === name) return void response.end(Buffer.from(archive))
        if (archive && download[2] === `${name}.sha256`) return void response.end(checksumLine(archive, name))
      }
      if (/^\/raw\.githubusercontent\.com\/Jalez\/kehikko-sample\/v[\d.]+\/package\.json$/.test(request.url)) {
        return void response.end(JSON.stringify({ dependencies: { 'kehikot-module-protocol': 'git+https://x#v2.102.0' } }))
      }
      response.statusCode = 404
      response.end('not found')
    })
    const githubPort = await freePort()
    await new Promise((done) => github.listen(githubPort, '127.0.0.1', done))

    /* Only v1.0.0 is tagged at first: v1.1.0 is published once the module runs. */
    const origin = join(dir, 'sample.git')
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
    const work = join(dir, 'work')
    execFileSync('git', ['init', '-q', '-b', 'main', work])
    const git = (...args) => execFileSync('git', ['-C', work, '-c', 'user.name=Scratch', '-c', 'user.email=scratch@example.invalid', ...args], { stdio: 'pipe' })
    writeFileSync(join(work, 'README.md'), 'sample\n')
    git('add', '.')
    git('commit', '-q', '-m', 'release')
    git('tag', '-a', 'v1.0.0', '-m', 'v1.0.0')
    git('push', '-q', origin, 'main', '--tags')
    const gitconfig = join(dir, 'gitconfig')
    writeFileSync(gitconfig, `[url "${origin}"]\n\tinsteadOf = https://github.com/${REPO}.git\n`)

    const myModules = join(dir, 'my-modules.json')
    const port = await freePort()
    writeFileSync(myModules, JSON.stringify({ modules: [{ id: ID, name: 'Sample', repo: REPO, host: 'github.com', port, summary: 'A sample.', tags: [], added: '2026-12-14' }] }))

    const pageUrl = await bootHost('keep-update', {
      env: {
        KEHIKOT_ONBOARDING: 'off',
        KEHIKOT_MY_MODULES: myModules,
        KEHIKOT_SHIM_HTTPS: `http://127.0.0.1:${githubPort}`,
        BUN_OPTIONS: `--preload=${join(HOST, 'dev/fixtures/https-shim.ts')}`,
        GIT_CONFIG_GLOBAL: gitconfig,
        GIT_CONFIG_NOSYSTEM: '1',
      },
      before: async ({ root }) => {
        const target = join(root, 'installed', ID)
        const archive = releases['v1.0.0']
        const out = unpackBundle(archive, target, { sha256: sha256(archive), id: ID, version: '1.0.0' })
        if (!out.ok) throw new Error(out.why)
        /* Set to stay running: the host never stops it by itself. */
        writeFileSync(join(root, 'modules', `${ID}.json`), JSON.stringify({ url: `http://127.0.0.1:${port}`, dir: target, keep: true }))
      },
    })
    const api = `http://127.0.0.1:${scratch.api}`
    const installed = join(scratch.root, 'installed', ID)
    const previous = join(scratch.root, 'installed', '.previous', ID)
    const headers = { origin: new URL(pageUrl).origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }
    const post = (path, body) => fetch(`${api}${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
    const registered = () => {
      try {
        return JSON.parse(readFileSync(join(scratch.root, 'modules', `${ID}.json`), 'utf8')).url ?? null
      } catch {
        return null
      }
    }
    const manifestNow = async () => {
      try {
        return await (await fetch(`${registered()}${WELL_KNOWN}`)).json()
      } catch {
        return null
      }
    }
    const until = async (what, test, ms = 60_000) => {
      const end = Date.now() + ms
      while (Date.now() < end) {
        const got = await test()
        if (got) return got
        await sleep(300)
      }
      throw new Error(`nothing: ${what}`)
    }
    const where = () => cwdOnPort(Number(new URL(registered() ?? 'http://x:1').port))
    /** Healthy: it answers as the installed version, from its own folder. */
    const healthy = async () => (await manifestNow())?.version === '1.1.0' && where() === installed

    /* 1. Installed, kept, running. */
    const started = await post('/host/start', { module: ID })
    expect(started.ok, `the host starts the installed bundle (${started.status})`)
    expect(Boolean(await until('v1.0.0 answers', async () => (await manifestNow())?.version === '1.0.0').catch(() => false)), 'it answers as 1.0.0')

    /* 2. v1.1.0 published; Update pressed while it runs. */
    git('tag', '-a', 'v1.1.0', '-m', 'v1.1.0')
    git('push', '-q', origin, '--tags')
    const checked = await (await fetch(`${api}/host/updates?fetch=1`, { headers })).json()
    expect(checked.checkouts.find((one) => one.id === ID)?.release?.target === 'v1.1.0', 'Check now finds v1.1.0 waiting')
    const updating = await post('/host/updates', { id: ID })
    const lines = (await updating.text()).split('\n').filter(Boolean).map((one) => JSON.parse(one))
    const done = lines.find((one) => one.done)?.done
    expect(done?.module?.ran === 'stale' && done.module.kept === true, `the update is left kept: its module runs on (${JSON.stringify(done?.module)})`)
    expect(readBundleInfo(installed)?.version === '1.0.0', 'the installed copy stays 1.0.0 under the process that runs it')
    expect((await manifestNow())?.version === '1.0.0', 'and the module still answers as 1.0.0')
    const after = where()
    expect(after === installed, `its process runs on from its own folder, not from ${previous} (${after})`)
    /* What the page keeps of that press: the row's outcome (`outcomeOf`). */
    let outcome = done ? outcomeOf(ID, done) : null

    /* 3. The host relaunched: the module runs on, and nobody holds it. */
    await relaunchHost()
    expect((await manifestNow())?.version === '1.0.0', 'the module outlived the host')

    /* 4. Each offered press, round after round, until it is healthy. */
    const pressed = []
    let rounds = 0
    while (!(await healthy()) && rounds < 5) {
      rounds += 1
      /* A host just relaunched reads its places as it starts: wait until the module's row is there. */
      const check = await until('the Updates panel lists the module', async () => {
        const got = await (await fetch(`${api}/host/updates`, { headers })).json().catch(() => null)
        return got?.checkouts?.some((one) => one.id === ID) ? got : null
      })
      const reading = check.checkouts.find((one) => one.id === ID)
      const told = toldOf(check, outcome ? { [ID]: outcome } : {}, () => false)[ID]
      const row = moduleRow(reading, outcome, null, undefined, told)
      const shows = rowShows(row, outcome, reading)
      const presses = rowPresses(row, shows, outcome)
      console.log(`round ${rounds}: the row shows ${shows ?? 'nothing'} (${row.state}${row.reason ? `: ${row.reason}` : ''}); offered: ${presses.join(', ') || 'nothing'}`)
      if (!presses.length) {
        expect(false, `round ${rounds}: the module runs 1.0.0 from ${where()} and the row offers nothing — the person cannot see it, nor get out`)
        break
      }
      let any = false
      for (const one of presses) {
        if (one === 'retry') {
          const answer = await (await post('/host/start', { module: ID })).json()
          pressed.push(`retry: ${answer.ok ? 'done' : answer.why}`)
          outcome = restartOutcome(answer.ok ? null : { why: answer.why, detail: [], ...(answer.kept ? { kept: true } : {}), ...(answer.external ? { external: true } : {}) })
          any ||= answer.ok === true
        } else if (one === 'anyway') {
          const armed = await (await post('/host/restart-anyway', { module: ID, press: 'arm' })).json()
          if (!armed.ok) {
            pressed.push(`anyway (arm): ${armed.why}`)
            continue
          }
          const confirmed = await (await post('/host/restart-anyway', { module: ID, press: 'confirm', token: armed.armed.token })).json()
          pressed.push(`anyway: ${confirmed.ok ? 'done' : confirmed.why}`)
          outcome = restartOutcome(confirmed.ok ? null : { why: confirmed.why, detail: [] })
          any ||= confirmed.ok === true
        } else if (one === 'update') {
          const answer = await post('/host/updates', { id: ID })
          const finished = (await answer.text()).split('\n').filter(Boolean).map((one) => JSON.parse(one)).find((one) => one.done)?.done
          outcome = finished ? outcomeOf(ID, finished) : outcome
          pressed.push(`update: ${finished?.module?.ran ?? 'no answer'}`)
          any = true
        }
        if (await healthy()) break
      }
      for (const one of pressed.splice(0)) console.log(`  pressed ${one}`)
      if (!any) {
        expect(false, `round ${rounds}: every offered press was refused`)
        break
      }
      await until('it answers after the press', async () => (await manifestNow()) !== null, 30_000).catch(() => null)
    }
    const ended = await healthy()
    expect(ended, `the row ends healthy: it answers as ${(await manifestNow())?.version ?? 'nothing'} from ${where()}`)
    if (failures.length) console.log(readFileSync(join(scratch.root, 'api.log'), 'utf8').split('\n').slice(-25).join('\n'))
  } finally {
    github?.close()
    stop()
  }
  if (check && failures.length) {
    console.error(`a kept module updated while it ran was left with no way out: ${failures.join('; ')}`)
    process.exitCode = 1
  } else if (!failures.length) console.log('the kept module came out healthy: updated while it ran, the host relaunched, and the row got it out')
  return failures
}

if (import.meta.main || process.argv[1]?.endsWith('keep-update.drive.mjs')) {
  await keepUpdateDrive({ check: process.env.CHECK === '1' })
}
