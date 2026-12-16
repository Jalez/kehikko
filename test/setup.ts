/**
 * No test may reach a person's machine.
 *
 * This host keeps machine-level state — the module registry, the canvases
 * database, the materialised module versions, the installed official modules
 * and the logs of the modules it starts (`server/base/machineDirs.ts`), and it edits
 * Claude Code's own configuration (`server/agents/agents.ts`). The DEFAULT location of
 * each is the real one, under the home directory of whoever runs the suite, and
 * a host they are using at that moment reads the same files: a registration
 * written there is a module appearing in somebody's app.
 *
 * Tests pointed these somewhere safe one at a time, each with its own
 * `process.env` line, and that held exactly as long as every one of them put
 * back what it found. One did not: `register.test.ts` ended with
 * `delete process.env.KEHIKOT_MODULES_DIR`, and every test loaded after it in
 * the same process resolved the real registry.
 *
 * So it is not left to each test. Before any test file is loaded, every one of
 * those locations is a directory under one scratch directory, and a test that
 * saves and restores a variable restores THIS. Then, before and after every
 * test, each location the code would resolve is checked: one under the real
 * home fails the test, naming the variable and where it would have written. (A
 * test may still set `HOME` to a scratch home and remove an override — that
 * resolves under its scratch home, and passes.)
 *
 * The same idea as `test/setup.ts` in the protocol package, which guards the
 * one location it writes.
 */
import { afterEach, beforeEach } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join, sep } from 'node:path'

import { agentConfigFile } from '../server/agents/agents.ts'
import { claudeSkillsDir } from '../server/agents/skills.ts'
import {
  appProtocolsFile,
  githubCacheFile,
  githubAccountFile,
  browserProfileDir,
  factoryDir,
  frameDbFile,
  installsDir,
  keysDir,
  launchDir,
  layoutsDir,
  runDir,
  tryDir,
  hostLogFile,
  logsDir,
  pageLogFile,
  modulesDir,
  myModulesFile,
  officialListFile,
  updateFeedFile,
  versionsDir,
} from '../server/base/machineDirs.ts'
import { carryLaunch } from './launched.ts'

/* Read once, before any test can set `HOME` to something else. */
const REAL_HOME = realpathSync(homedir())
const TMP = realpathSync(tmpdir())
const SCRATCH = mkdtempSync(join(TMP, 'kehikko-tests-'))
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }))

/**
 * Every machine-level location this host can write: the variable that moves
 * it, where the suite puts it, and the function the code itself resolves it
 * with. A new one in `machineDirs.ts` belongs here.
 */
const LOCATIONS: ReadonlyArray<{ variable: string; scratch: string; resolved: () => string }> = [
  { variable: 'KEHIKOT_MODULES_DIR', scratch: join(SCRATCH, 'modules'), resolved: () => modulesDir() },
  { variable: 'KEHIKOT_FRAME_DB', scratch: join(SCRATCH, 'frame.sqlite'), resolved: () => frameDbFile() },
  { variable: 'KEHIKOT_VERSIONS_DIR', scratch: join(SCRATCH, 'versions'), resolved: () => versionsDir() },
  { variable: 'KEHIKOT_INSTALLS_DIR', scratch: join(SCRATCH, 'installed'), resolved: () => installsDir() },
  { variable: 'KEHIKOT_OFFICIAL_CACHE', scratch: join(SCRATCH, 'official-modules.json'), resolved: () => officialListFile() },
  { variable: 'KEHIKOT_UPDATE_FEED_CACHE', scratch: join(SCRATCH, 'update-feed.json'), resolved: () => updateFeedFile() },
  { variable: 'KEHIKOT_APP_PROTOCOLS_CACHE', scratch: join(SCRATCH, 'app-protocols.json'), resolved: () => appProtocolsFile() },
  { variable: 'KEHIKOT_GITHUB_CACHE', scratch: join(SCRATCH, 'github-cache.json'), resolved: () => githubCacheFile() },
  { variable: 'KEHIKOT_GITHUB_ACCOUNT', scratch: join(SCRATCH, 'github-account.json'), resolved: () => githubAccountFile() },
  { variable: 'KEHIKOT_MY_MODULES', scratch: join(SCRATCH, 'my-modules.json'), resolved: () => myModulesFile() },
  { variable: 'KEHIKOT_LOGS_DIR', scratch: join(SCRATCH, 'logs'), resolved: () => logsDir() },
  /* The host's own log and the page's, in the same folder: the same variable moves them (`hostLog.ts`, `pageLog.ts`). */
  { variable: 'KEHIKOT_LOGS_DIR', scratch: join(SCRATCH, 'logs'), resolved: () => hostLogFile() },
  { variable: 'KEHIKOT_LOGS_DIR', scratch: join(SCRATCH, 'logs'), resolved: () => pageLogFile() },
  { variable: 'KEHIKOT_BROWSER_PROFILE', scratch: join(SCRATCH, 'browser-profile'), resolved: () => browserProfileDir() },
  { variable: 'KEHIKOT_KEYS_DIR', scratch: join(SCRATCH, 'keys'), resolved: () => keysDir() },
  { variable: 'KEHIKOT_FACTORY_DIR', scratch: join(SCRATCH, 'factory'), resolved: () => factoryDir() },
  { variable: 'KEHIKOT_LAUNCH_DIR', scratch: join(SCRATCH, 'launch'), resolved: () => launchDir() },
  /* Try it's own store (protocol 2.169.0): the host never writes it, but a scratch host's modules must not reach the real one. */
  { variable: 'KEHIKOT_TRY_DIR', scratch: join(SCRATCH, 'try'), resolved: () => tryDir() },
  { variable: 'KEHIKOT_LAYOUTS_DIR', scratch: join(SCRATCH, 'layouts'), resolved: () => layoutsDir() },
  /* The module host's control socket (`server/moduleHost/wire.ts`). */
  { variable: 'KEHIKOT_RUN_DIR', scratch: join(SCRATCH, 'run'), resolved: () => runDir() },
  { variable: 'CLAUDE_CONFIG', scratch: join(SCRATCH, 'claude.json'), resolved: () => agentConfigFile() },
  /* Claude Code's personal skills, beside its config: the same variable moves both. */
  { variable: 'CLAUDE_CONFIG', scratch: join(SCRATCH, 'claude.json'), resolved: () => claudeSkillsDir() },
]

/**
 * What a host hands the programs it runs, and the desktop shell hands its host: never the suite's. An agent session
 * runs the suite from inside Kehikot, so its shell holds them — the launch secret of the host it runs under (the
 * v0.17 app sets it), that host's address and origins, the shell's ports. Inherited, every host, module and fixture a
 * test spawns would take that secret for its own and fence its doors against the test: 29 host-start and launch tests
 * timed out locally while CI, whose shell has none of them, passed. So the suite starts from CI's shell, whoever runs
 * it. A test that wants one sets it, and puts back what it found. A new variable a host or the shell hands down
 * belongs here.
 */
export const INHERITED = [
  /* The launch (`server/base/launchSecret.ts`, `hostLaunch.ts`). */
  'KEHIKOT_LAUNCH_SECRET',
  'KEHIKKO_SHELL_LAUNCH',
  /* What a host tells the modules it starts (`server/modules/launch.ts`). */
  'KEHIKOT_HOST',
  'KEHIKOT_ORIGIN',
  'KEHIKOT_ORIGINS',
  'KEHIKOT_RESTART_REASON',
  'KEHIKOT_RESTART_VERSION',
  'KEHIKOT_START_TOKEN',
  /* Plumbing between the desktop shell and its host. */
  'KEHIKKO_RESTART_FILE',
  'KEHIKKO_APP_VERSION',
  'KEHIKKO_HOST_DIR',
  'KEHIKKO_PORT',
  'KEHIKKO_API_PORT',
] as const

function pointAtScratch(): void {
  for (const { variable, scratch } of LOCATIONS) process.env[variable] = scratch
  /* And no test asks GitHub for the official module list (`officialSource.ts`). */
  process.env.KEHIKOT_OFFICIAL_LIST = 'off'
  /* The suite holds every host it spawns to the launch (`launchRule`), whatever this release's default; the carry phase has its own test (`launch-carry-host.test.ts`). */
  process.env.KEHIKOT_LAUNCH_REQUIRE = '1'
  /* And the launch is the suite's, never the shell's. An agent session that Kehikot started holds that Kehikot's
     secret and address: inherited, every host and module a test spawns would take the secret for its own and fence
     its doors against the test's calls, and code that asks "the host" would ask the person's. */
  for (const variable of INHERITED) delete process.env[variable]
  /* The desktop shell's restart request is a file it watches (`server.ts`): a test's host writes a scratch one, never the app's. */
  process.env.KEHIKKO_RESTART_FILE = join(SCRATCH, 'restart-request')
  /* Nor for the update feed (`updateFeed.ts`). */
  process.env.KEHIKOT_UPDATE_FEED = 'off'
  /* Nor for the app tags that say which protocol each Kehikot shipped (`appProtocols.ts`). */
  process.env.KEHIKOT_APP_PROTOCOLS = 'off'
}

const under = (path: string, dir: string) => path === dir || path.startsWith(dir + sep)

function nothingIsReal(when: string): void {
  const real = LOCATIONS.map((location) => ({ ...location, where: location.resolved() })).filter(
    ({ where }) => under(where, REAL_HOME) && !under(where, TMP),
  )
  if (real.length === 0) return
  /* Put them back first, so one test's mistake is one failure and not every later test's. */
  pointAtScratch()
  throw new Error(
    `${when}, ${real.map(({ variable, where }) => `${variable} resolved to ${where}`).join(' and ')} — under the real home `
      + 'directory, where a host somebody is using reads and writes. A test that moves one of these must put back what '
      + 'it found, never delete it.',
  )
}

/**
 * No test runs the real `claude` either. The host writes Claude Code's configuration by running it
 * (`runClaude`, `server/agents/register.ts`), and the CLI keeps its own config, wherever its own
 * environment says: a press or a sync that got past a test's guard once ran the real binary. So the
 * first `claude` on this process's PATH — and on every host and module a test spawns, which inherit
 * it — is a stand-in that changes nothing, says so, and leaves a line in `CLAUDE_RAN`; a test after
 * which that file exists fails, naming what was asked. A test that means to run `claude` hands the
 * code a `Runner` (as `agent-sync.test.ts` and `register.test.ts` do), never the binary.
 */
const STAND_IN_BIN = join(SCRATCH, 'bin')
const CLAUDE_RAN = join(SCRATCH, 'claude-ran')
mkdirSync(STAND_IN_BIN, { recursive: true })
writeFileSync(
  join(STAND_IN_BIN, 'claude'),
  `#!/bin/sh\necho "$*" >> '${CLAUDE_RAN}'\necho "The test suite never runs the real claude." >&2\nexit 1\n`,
)
chmodSync(join(STAND_IN_BIN, 'claude'), 0o755)
process.env.PATH = [STAND_IN_BIN, ...(process.env.PATH ?? '').split(delimiter).filter((one) => one && one !== STAND_IN_BIN)].join(delimiter)

function claudeNeverRan(): void {
  if (!existsSync(CLAUDE_RAN)) return
  const asked = readFileSync(CLAUDE_RAN, 'utf8').trim()
  rmSync(CLAUDE_RAN, { force: true })
  throw new Error(`After this test, \`claude ${asked}\` had been run: the stand-in answered, but code under test reached for the real binary. Hand it a Runner instead.`)
}

pointAtScratch()
/* A host a test spawns asks its launch secret of programs and its session of pages: carried, as Kehikot's own would (`launched.ts`). */
carryLaunch()
nothingIsReal('Before any test ran')
beforeEach(() => nothingIsReal('Before this test'))
afterEach(() => nothingIsReal('After this test'))
afterEach(claudeNeverRan)
/* A test's project folders go with it, unheard: their watches go too (`describedWatch.ts`). Loaded after the scratch is set. */
afterEach(async () => (await import('../server/projects/describedWatch.ts')).unwatchEveryFolder())

/*
 * Every page a browser test opens is held to the UI rules (`docs/ui-rules.md`): the drives, the shots scripts
 * and the behaviour pilot all run Playwright under node, and inherit this, so `dev/ui-guard.mjs` arms each
 * context they make. Only where browser tests run (`test/browser-gate.ts`); `KEHIKOT_UI_INVARIANTS=off` skips it.
 */
if (process.env.KEHIKOT_BROWSER_TESTS === '1' && process.env.KEHIKOT_UI_INVARIANTS !== 'off') {
  const guard = `--import=${JSON.stringify(new URL('../dev/ui-guard.mjs', import.meta.url).href)}`
  if (!(process.env.NODE_OPTIONS ?? '').includes('ui-guard.mjs')) process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} ${guard}`.trim()
}
