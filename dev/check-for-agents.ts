/**
 * `bun dev/check-for-agents.ts` (a step of `bun run verify`): what Kehikot tells agents changed stays as it was told.
 *
 * - The numbered sections of `FOR_AGENTS.md` are frozen: their hash is `FROZEN_SHA256`. A change for agents is a file
 *   in `for-agents/`, numbered by its place in main's history (`server/agents/forAgents.ts`); a frozen section edited is
 *   a change already told to every agent, retold under the same number.
 * - The text the host serves (`assembleForAgents`) ends with those sections byte for byte, begins with the file's
 *   head, and says the frozen changes as the file says them (`hostChanges`), and every number in it is said.
 * - Each file in `for-agents/` is one or two bullets (`bulletsOf`), each within `AGENT_CHANGES_MOST.chars`, which is
 *   what a session is told whole.
 * - No file in `for-agents/` is renamed against the branch merged into (`RATCHET_BASE`, `origin/main` when unset): a
 *   number is a file's place in history, so a rename on a branch looks like a new change to some readers.
 *
 * Replaces `for-agents.test.ts` ("this repository") and `agent-changes.test.ts:90` (FOR_AGENTS.md parses, every number
 * said), deleted with the unit tests (Jalez/kehikko#1092). It needs the whole history (CI checks out with
 * `fetch-depth: 0`).
 */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { AGENT_CHANGES_MOST } from 'kehikot-module-protocol'

import { hostChanges } from '../server/agents/agentChanges.ts'
import { assembleForAgents, bulletsOf } from '../server/agents/forAgents.ts'
import { baseCommit, git, report } from './ratchet.ts'

const HOST = join(import.meta.dir, '..')
const FILE = 'FOR_AGENTS.md'
/** The numbered sections of FOR_AGENTS.md, frozen when `for-agents/` began. */
const FROZEN_SHA256 = 'ce1b855140646d72daab22520723237d297fd4671b0e2ff84d8a9d1735c237ad'

const said: string[] = []
const frozen = readFileSync(join(HOST, FILE), 'utf8')
const at = frozen.search(/^## \d+$/m)
const sections = at < 0 ? '' : frozen.slice(at)
const sha = createHash('sha256').update(sections).digest('hex')
if (sha !== FROZEN_SHA256) said.push(`The numbered sections of ${FILE} changed (sha256 ${sha.slice(0, 12)}…, frozen ${FROZEN_SHA256.slice(0, 12)}…). They are frozen: a change for agents is a new file in for-agents/ (server/agents/forAgents.ts).`)

/* Every number in the file is said, in order. */
const read = hostChanges(frozen)
const numbers = [...frozen.matchAll(/^## (\d+)\s*$/gm)].map((match) => `${match[1]}.0.0`)
if (!read) said.push(`${FILE} does not read as changes for agents (hostChanges).`)
else if (JSON.stringify(read.changes.map((one) => one.version)) !== JSON.stringify(numbers)) said.push(`${FILE} numbers ${numbers.join(', ')}, but agents are told ${read.changes.map((one) => one.version).join(', ')}.`)

/* What the host serves keeps the frozen text, byte for byte. */
try {
  const text = await assembleForAgents(HOST)
  if (!text.endsWith(`\n\n${sections}`)) said.push(`What the host serves does not end with the frozen sections of ${FILE}, byte for byte.`)
  if (!text.startsWith(frozen.slice(0, at))) said.push(`What the host serves does not begin with the head of ${FILE}.`)
  const served = hostChanges(text)?.changes ?? []
  const top = Number.parseInt(sections.slice(3), 10)
  const old = served.filter((one) => Number.parseInt(one.version, 10) <= top)
  if (JSON.stringify(old) !== JSON.stringify(read?.changes.slice(0, old.length) ?? [])) said.push(`What the host serves says the frozen changes otherwise than ${FILE} does.`)
} catch (error) {
  said.push(`The changes for agents could not be assembled: ${error instanceof Error ? error.message : String(error)}`)
}

/* Each file a bullet or two, each told whole. */
const folder = join(HOST, 'for-agents')
for (const name of existsSync(folder) ? readdirSync(folder).sort() : []) {
  const path = `for-agents/${name}`
  try {
    for (const bullet of bulletsOf(path, readFileSync(join(HOST, path), 'utf8')).split('\n')) {
      const length = bullet.length - 2
      if (length > AGENT_CHANGES_MOST.chars) said.push(`${path}: a bullet of ${length} characters; a session is told at most ${AGENT_CHANGES_MOST.chars} of one (AGENT_CHANGES_MOST.chars).`)
    }
  } catch (error) {
    said.push(error instanceof Error ? error.message : String(error))
  }
}

/* None renamed against the branch merged into. */
const base = baseCommit()
const renamed = git('diff', '-M', '--diff-filter=R', '--name-status', base, '--', 'for-agents').split('\n').filter(Boolean)
for (const line of renamed) {
  const [, from, to] = line.split('\t')
  said.push(`${to} is ${from} renamed. A change's number is its file's place in history: keep the name, and reword the file instead.`)
}

process.exit(report(FILE, said, `${FILE}: the frozen sections as they were and served byte for byte; ${existsSync(folder) ? readdirSync(folder).length : 0} changes in for-agents/, each told whole, none renamed.`))
