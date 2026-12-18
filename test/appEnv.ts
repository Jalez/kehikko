/**
 * The first preload (`bunfig.toml`), before `setup.ts` and before anything it imports reads the environment.
 *
 * What a host hands the programs it runs, and the desktop shell hands its host, is never the suite's. An agent session
 * runs the suite from inside Kehikot, so its shell holds them: the launch secret of the host it runs under (the v0.17
 * app sets it), that host's address and origins, the port the shell's front passes connections to
 * (`KEHIKKO_LISTEN_PORT`: a host a test spawned listened THERE, not on its test's PORT, and its test was refused) and
 * the front's record socket. Inherited, every host, module and fixture a test spawns took them for its own: 37
 * host-start and launch tests failed locally while CI, whose shell has none of them, passed.
 *
 * So the suite starts from CI's shell, whoever runs it: EVERY variable with one of these prefixes is dropped, not a
 * list of today's (a variable added next year leaks the same way), as the protocol's own test preload does for modules
 * (`clearAppEnvironment`). What the suite needs, `setup.ts` sets; a test that wants one sets it, and puts back what it
 * found.
 */
export const APP_ENV_PREFIXES = ['KEHIKOT_', 'KEHIKKO_'] as const

/**
 * The suite's own switches, which whoever RUNS it sets to say what to run: never an app's, so never dropped.
 * `KEHIKOT_BROWSER_TESTS` is how `dev/bee-browser-tests.sh` turns the browser tests on (`browser-gate.ts`); dropped,
 * every browser test on bee was skipped and the run passed with nothing tested. `test/app-env.test.ts` holds this list
 * to the names that script sets and the suite reads.
 */
export const SUITE_SWITCHES: readonly string[] = ['KEHIKOT_BROWSER_TESTS', 'KEHIKOT_BEHAVIOUR_WORLDS', 'KEHIKOT_SCRATCH_PORTS', 'KEHIKOT_UI_INVARIANTS']

/**
 * Set once the suite's own process has dropped the shell's: a test that runs `bun test` again in a child (a DOM test in
 * a process of its own, a probe) hands it what it means it to have — `KEHIKKO_SETTINGS_DOM=1`, the scratch locations —
 * and the child keeps all of it. Dropped there too, a test that re-runs itself as a child by such a flag ran itself
 * again, without end. Never a variable a shell holds: `setup-launch-env.test.ts` takes it out to be one.
 */
export const SUITE_ENV = 'KEHIKKO_TEST_SUITE'

if (!process.env[SUITE_ENV]) {
  for (const name of Object.keys(process.env)) if (APP_ENV_PREFIXES.some((prefix) => name.startsWith(prefix)) && !SUITE_SWITCHES.includes(name)) delete process.env[name]
  process.env[SUITE_ENV] = String(process.pid)
}
