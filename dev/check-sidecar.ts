/**
 * `bun dev/check-sidecar.ts` (a step of `bun run verify`): the desktop host's build (`dev/build-sidecar.ts`) keeps its
 * shape. This repository's CI does not build the sidecar — the app's release does — so a change here would first be
 * seen in a released app.
 *
 * - It is minified for syntax only, with its source map inside (`SIDECAR_FLAGS`, given to `bun build`): a profile the
 *   host takes of itself and every stack trace in its log then name the function and its file and line. `--minify`,
 *   `--minify-identifiers` or `--minify-whitespace` would make them bundle positions and mangled names.
 * - The binary's entry asks `asBun` before the server loads: given arguments, the binary is running a script (a
 *   session's status line), not starting a second host.
 * - It hands over what changed for agents (`assembleForAgents(ROOT)`, then `embedForAgents`) after that question and
 *   before `server.ts` loads, so the compiled host never assembles it from a history it does not have.
 *
 * Replaces `perf-recorder.test.ts:398`, `as-bun.test.ts:27` and `for-agents.test.ts:183`, deleted with the unit tests
 * (Jalez/kehikko#1092).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { report } from './ratchet.ts'

const FILE = 'dev/build-sidecar.ts'
const script = readFileSync(join(import.meta.dir, '..', FILE), 'utf8')
/* The script's code, not what its comments say about flags. */
const code = script.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
const said: string[] = []

const flags = /const SIDECAR_FLAGS = (\[[^\]]*\])/.exec(code)?.[1]
if (flags === undefined) said.push('SIDECAR_FLAGS is gone: the flags the binary is minified with are not said in one place.')
else if (flags.replace(/\s/g, '') !== "['--minify-syntax','--sourcemap']") said.push(`SIDECAR_FLAGS is ${flags}; it is ['--minify-syntax', '--sourcemap'], so the host's profiles and stack traces keep their names, files and lines.`)
if (!/\.\.\.SIDECAR_FLAGS\b/.test(code)) said.push('SIDECAR_FLAGS is not given to the build.')
for (const flag of ['--minify', '--minify-identifiers', '--minify-whitespace']) {
  if (new RegExp(`['"\`]${flag}['"\`]`).test(code)) said.push(`The build is given ${flag}: the host's profiles and stack traces would name bundle positions, not functions.`)
}

const asked = code.indexOf('asBun(process.argv, Bun.main)')
const embedded = code.indexOf("'embedForAgents(forAgents)'")
const server = code.indexOf("join(ROOT, 'server', 'server.ts')")
if (asked < 0) said.push("The binary's entry never asks asBun(process.argv, Bun.main): given a script to run, it would start a second host.")
if (server < 0) said.push("The binary's entry loads no server/server.ts.")
if (!code.includes('assembleForAgents(ROOT)')) said.push('The build does not assemble what changed for agents (assembleForAgents(ROOT)).')
if (embedded < 0) said.push("The binary's entry does not hand over what changed for agents (embedForAgents(forAgents)).")
if (asked >= 0 && server >= 0 && asked > server) said.push('The entry loads the server before it asks asBun.')
if (embedded >= 0 && asked >= 0 && embedded < asked) said.push('The entry hands over what changed for agents before it asks asBun.')
if (embedded >= 0 && server >= 0 && embedded > server) said.push('The entry loads the server before it hands over what changed for agents: the compiled host would assemble them from a history it does not have.')

process.exit(report(FILE, said, `${FILE}: syntax-only minify with its source map, asBun asked and the changes for agents handed over before the server loads.`))
