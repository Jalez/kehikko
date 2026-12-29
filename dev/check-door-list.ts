/**
 * `bun dev/check-door-list.ts` (a step of `bun run verify`): `test/fixtures/mcp-tool-list.json` is what the host's door
 * answers today, byte for byte, and the door lists exactly its advertised tools.
 *
 * Agents learn every tool from that list — its instructions, names, descriptions, argument schemas and order — and the
 * scoreboard's `doorTokens` budget is read from the file (`dev/scoreboard/static.ts`). A file nothing holds to the door
 * goes stale, and the budget measures a list no agent is given. So a change to a tool's wording or schema is a change to
 * that file too, made on purpose and seen in review: `bun dev/check-door-list.ts --write` writes it.
 *
 * Replaces `test/mcp-tool-list.test.ts`, deleted with the unit tests (Jalez/kehikko#1092).
 */
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOST = join(import.meta.dir, '..')
const FIXTURE = 'test/fixtures/mcp-tool-list.json'

/* The door is built from the host's own modules, which resolve machine-level locations: every one is under a scratch
   home here, and nothing is asked of GitHub, as in the test suite (`test/setup.ts`). */
const SCRATCH = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-door-list-')))
process.on('exit', () => rmSync(SCRATCH, { recursive: true, force: true }))
process.env.HOME = SCRATCH
process.env.KEHIKOT_FRAME_DB = join(SCRATCH, 'frame.sqlite')
process.env.KEHIKOT_MODULES_DIR = join(SCRATCH, 'modules')
process.env.CLAUDE_CONFIG = join(SCRATCH, 'claude.json')
process.env.KEHIKOT_OFFICIAL_LIST = 'off'
process.env.KEHIKOT_UPDATE_FEED = 'off'
process.env.KEHIKOT_APP_PROTOCOLS = 'off'

const { open } = await import('../server/projects/canvasesSchema.ts')
const { LISTED_NAMES } = await import('../server/mcp/names.ts')
const { mcp } = await import('../server/mcp/mcp.ts')
type Door = Parameters<typeof mcp>[1]

const door = (): Door =>
  ({ db: open(':memory:'), which: () => ({ ok: false, why: 'none' }), wake: () => {}, epicsChanged: () => {}, dispositionsChanged: () => {}, seen: async () => [] }) as unknown as Door

/** What the door answers an agent that connects: its instructions and its tools, as `tools/list` gives them. */
async function listed(): Promise<{ instructions: string; tools: { name: string }[] }> {
  const about = { name: 'kehikko', version: '0' }
  const hello = await mcp({ id: 1, method: 'initialize' }, door(), about)
  const tools = await mcp({ id: 2, method: 'tools/list' }, door(), about)
  return {
    instructions: (hello.body as { result: { instructions: string } }).result.instructions,
    tools: (tools.body as { result: { tools: { name: string }[] } }).result.tools,
  }
}

/** What is wrong with the file against what the door answers, and with the list against `LISTED_NAMES`. */
function problemsOf(now: { tools: { name: string }[] }, file: string, names: readonly string[]): string[] {
  const said: string[] = []
  const live = `${JSON.stringify(now, null, 2)}\n`
  if (live !== file) {
    const a = live.split('\n')
    const b = file.split('\n')
    let at = 0
    while (at < a.length && a[at] === b[at]) at += 1
    said.push(
      `${FIXTURE} is not what the door answers: first difference at line ${at + 1}.\n  file: ${(b[at] ?? '(ends)').slice(0, 200)}\n  door: ${(a[at] ?? '(ends)').slice(0, 200)}\n`
        + `If the change to the door is meant, run \`bun dev/check-door-list.ts --write\` and commit ${FIXTURE}.`,
    )
  }
  const listedNames = now.tools.map((tool) => tool.name)
  const twice = listedNames.filter((name, at) => listedNames.indexOf(name) !== at)
  if (twice.length) said.push(`tools/list gives ${[...new Set(twice)].join(', ')} more than once.`)
  const expected = new Set(names)
  const given = new Set(listedNames)
  // Providers suppress their fallback pair when moduleEnv advertises this host.
  for (const name of ['send_message', 'read_messages']) {
    if (!given.has(name)) said.push(`The host advertises messaging but tools/list lacks ${name}.`)
  }
  const unlisted = names.filter((name) => !given.has(name))
  const unexpected = listedNames.filter((name) => !expected.has(name))
  if (unlisted.length) said.push(`The door should list ${unlisted.join(', ')} (LISTED_NAMES, server/mcp/names.ts) but tools/list does not give ${unlisted.length === 1 ? 'it' : 'them'}.`)
  if (unexpected.length) said.push(`tools/list gives ${unexpected.join(', ')}, which LISTED_NAMES (server/mcp/names.ts) does not name.`)
  return said
}

/** Check the listings still sent by providers released before the host capability. */
async function checkForwarders(problems: string[]) {
  const { messageTools } = await import('kehikot-module-protocol')
  const { forCaller } = await import('../server/modules/moduleProxy.ts')
  const tools = [...messageTools(false, { older: true }), { name: 'sessions' }, { name: 'send_message', description: 'Unrelated' }]
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { tools } })
  for (const stream of [false, true]) {
    const reply = stream ? new Response(`data: ${body}\n\n`, { headers: { 'content-type': 'text/event-stream' } }) : new Response(body)
    const result = await forCaller(reply, async () => null)
    const listed = JSON.parse((result ?? '').replace(/^data: /, '')).result.tools
    if (JSON.stringify(listed) !== JSON.stringify(tools.slice(2))) problems.push('Provider discovery must omit only the two legacy message forwarders.')
  }
}

if (import.meta.main) {
  const now = await listed()
  const live = `${JSON.stringify(now, null, 2)}\n`
  if (process.argv.includes('--write')) {
    writeFileSync(join(HOST, FIXTURE), live)
    console.log(`${FIXTURE}: written, ${now.tools.length} tools.`)
    process.exit(0)
  }
  const problems = problemsOf(now, readFileSync(join(HOST, FIXTURE), 'utf8'), LISTED_NAMES)
  await checkForwarders(problems)
  for (const problem of problems) console.error(process.env.CI === 'true' ? `::error file=${FIXTURE}::${problem.replace(/\n/g, '%0A')}` : `${FIXTURE}: ${problem}`)
  if (!problems.length) console.log(`${FIXTURE}: what the door answers, ${now.tools.length} tools, each one LISTED_NAMES names.`)
  process.exit(problems.length ? 1 : 0)
}
