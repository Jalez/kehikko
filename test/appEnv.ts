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

for (const name of Object.keys(process.env)) if (APP_ENV_PREFIXES.some((prefix) => name.startsWith(prefix))) delete process.env[name]
