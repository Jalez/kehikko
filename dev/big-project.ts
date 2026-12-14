/**
 * A large synthetic project, for the big-project benchmark (`dev/big-project-bench.ts`) and the test that holds the
 * host's reads to not growing with a project (`test/big-project-reads.test.ts`).
 *
 *   bun dev/big-project.ts <empty folder> [--epics 200] [--spaces 1000] [--tracker-mb 5]
 *
 * Writes, in the tree layout the host reads (`.kehikot/modules/host/space.json` for Root, `spaces/<id>/…` below):
 * `epics` top-level spaces, each holding an epic (`epic.json`), and under them spaces down to depth 4 until there are
 * `spaces` in all; a Journeys plan (`steps.json`) per epic of 8 steps naming tracker refs, a module's holdings
 * (`parts.json`) in every part, and a tracker reading of about `tracker-mb` MB (`.kehikot/host/tracker-reading.json`)
 * whose rows those refs name. A `.git/config` with one GitHub remote makes the project's tracker source.
 *
 * Nothing is read from or written outside the folder given; nothing names a person or a real repository.
 */
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { writeSpaceHoldings, writeSpacePlan } from 'kehikot-module-protocol/serve'

export interface BigProjectOptions {
  epics?: number
  spaces?: number
  trackerMb?: number
  /** Steps per epic's plan. */
  steps?: number
}

export interface BigProject {
  dir: string
  epics: string[]
  /** Every space's path of ids, Root excluded, parents first. */
  spaces: string[][]
  /** The deepest spaces' paths. */
  deepest: string[][]
  rows: number
}

const REPO = 'example-org/example-repo'
const HOST = 'github.com'
const DAY = '2026-12-01T00:00:00.000Z'

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`

function writeSpace(base: string, ids: readonly string[], record: Record<string, unknown>, epic?: Record<string, unknown>): void {
  const dir = join(base, ...ids.flatMap((id) => ['spaces', id]), 'modules', 'host')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'space.json'), json({ version: 1, ...record }))
  if (epic) writeFileSync(join(dir, 'epic.json'), json(epic))
}

/** One synthetic tracker row, in the shape a GitHub read keeps (`trackerRowSchema`). */
function row(number: number, bodyBytes: number): Record<string, unknown> {
  const change = number % 3 === 0
  const state = number % 5 === 0 ? (change ? 'merged' : 'closed') : 'open'
  const at = new Date(Date.parse(DAY) - number * 60_000).toISOString()
  return {
    ref: `gh#${number}`,
    tracker: 'github',
    host: HOST,
    repo: REPO,
    number,
    kind: change ? 'change' : 'issue',
    state,
    title: `Synthetic item ${number}: a title long enough to look like the titles people write for their work`,
    url: `https://${HOST}/${REPO}/${change ? 'pull' : 'issues'}/${number}`,
    ...(change ? { draft: false } : {}),
    labels: number % 4 === 0 ? ['bug', 'area: host'] : ['enhancement'],
    assignees: ['someone'],
    author: 'someone',
    createdAt: at,
    updatedAt: at,
    closedAt: state === 'open' ? null : at,
    ...(change ? { mergedAt: state === 'merged' ? at : null } : {}),
    links: number > 10 ? [`gh#${number - 7}`] : [],
    ...(change ? { reviewers: [], lastPushAt: at, baseBranch: 'main', headBranch: `branch-${number}`, discussions: { resolved: 1, unresolved: 0 } } : {}),
    authorLogin: 'someone',
    assigneeLogins: ['someone'],
    myRoles: ['author'],
    lastActivity: { login: 'someone', at, kind: 'comment', mine: true },
    people: { someone: { name: 'Some One', avatarUrl: `https://avatars.example.org/u/1?s=48&v=${number % 7}` } },
    readAt: at,
    body: `A synthetic body for item ${number}. `.repeat(Math.max(1, Math.round(bodyBytes / 34))),
  }
}

export function generateBigProject(dir: string, options: BigProjectOptions = {}): BigProject {
  const epicCount = options.epics ?? 200
  const spaceCount = Math.max(options.spaces ?? 1000, epicCount)
  const trackerMb = options.trackerMb ?? 5
  const stepCount = options.steps ?? 8
  if (existsSync(dir) && readdirSync(dir).length) throw new Error(`${dir} is not empty`)
  const base = join(dir, '.kehikot')
  mkdirSync(join(dir, '.git'), { recursive: true })
  writeFileSync(join(dir, '.git', 'config'), `[remote "origin"]\n\turl = https://${HOST}/${REPO}.git\n`)
  writeFileSync(join(dir, 'README.md'), 'A synthetic project for a benchmark.\n')

  /* The tree's shape: epics at depth 1; then two parts under each (depth 2), then one space under the first part
     (depth 3) and one under that (depth 4), as many epics as the count allows, round robin by depth. */
  const epics = Array.from({ length: epicCount }, (_, e) => `epic-${e}`)
  const children = new Map<string, string[]>()
  const spaces: string[][] = epics.map((one) => [one])
  const add = (parent: string[], id: string) => {
    const path = [...parent, id]
    const key = parent.join('/')
    children.set(key, [...(children.get(key) ?? []), id])
    spaces.push(path)
    return path
  }
  const deepest: string[][] = []
  outer: for (let round = 0; ; round++) {
    for (const epic of epics) {
      if (spaces.length >= spaceCount) break outer
      const first = add([epic], `part-${round * 2}`)
      if (spaces.length >= spaceCount) break outer
      add([epic], `part-${round * 2 + 1}`)
      if (spaces.length >= spaceCount) break outer
      const third = add(first, `task-${round}`)
      if (spaces.length >= spaceCount) break outer
      deepest.push(add(third, `detail-${round}`))
    }
  }

  writeSpace(base, [], { migrated: '2026-12-01', order: epics })
  /* The protocol keeps at most 2 × `TRACKER_ROWS` (2000) rows: the size is made up of rows that many and that long. */
  const rowsWanted = Math.min(2000, Math.max(200, Math.round(trackerMb * 400)))
  const bodyBytes = Math.max(0, (trackerMb * 1024 * 1024) / rowsWanted - 1400)
  for (const path of spaces) {
    const key = path.join('/')
    const order = children.get(key) ?? []
    const name = path.at(-1)!.replace(/-/g, ' ').toUpperCase()
    if (path.length === 1) {
      const parts = order.map((id) => ({ id, name: id }))
      writeSpace(base, path, { name, order, summary: `What ${name} provides, in a few words` }, { slug: path[0], title: name, lede: `The ${name} epic.`, parts })
    } else writeSpace(base, path, { name, order })
  }
  /* Plans and holdings: one plan per epic (steps naming refs), one module's holdings per part. */
  let ref = 1
  for (const epic of epics) {
    const steps = Array.from({ length: stepCount }, (_, s) => ({
      id: `step-${s}`,
      title: `Step ${s} of ${epic}`,
      body: `What has to become true in step ${s}. `.repeat(6),
      refs: [`gh#${(ref++ % rowsWanted) + 1}`],
      after: s > 0 ? [`step-${s - 1}`] : [],
    }))
    writeSpacePlan(dir, 'kehikot.journeys', [epic], { phases: [], steps })
  }
  for (const path of spaces) {
    if (path.length !== 2) continue
    writeSpaceHoldings(dir, 'kehikot.notes', path, { documents: [`docs/${path.join('-')}.md`], refs: [`gh#${(ref++ % rowsWanted) + 1}`] })
  }

  const rows = Array.from({ length: rowsWanted }, (_, at) => row(at + 1, bodyBytes))
  mkdirSync(join(base, 'host'), { recursive: true })
  writeFileSync(
    join(base, 'host', 'tracker-reading.json'),
    JSON.stringify({
      version: 1,
      at: DAY,
      fullAt: DAY,
      sources: [{ tracker: 'github', host: HOST, repo: REPO, default: true, listed: true, at: DAY, error: null, listedAt: DAY, wholeAt: DAY, readsKey: 'issues,tasks,changes|30' }],
      rows,
      asked: [],
      detailed: [],
      agentAsked: [],
      agentDetailed: [],
      notFound: [],
      boards: [],
      branches: [],
    }),
  )
  return { dir, epics, spaces, deepest, rows: rowsWanted }
}

if (import.meta.main) {
  const [dir] = process.argv.slice(2)
  if (!dir) throw new Error('usage: bun dev/big-project.ts <empty folder> [--epics N] [--spaces N] [--tracker-mb N]')
  const arg = (name: string) => {
    const at = process.argv.indexOf(`--${name}`)
    return at >= 0 ? Number(process.argv[at + 1]) : undefined
  }
  const made = generateBigProject(dir, { epics: arg('epics'), spaces: arg('spaces'), trackerMb: arg('tracker-mb') })
  console.log(`${made.dir}: ${made.spaces.length} spaces under ${made.epics.length} epics, ${made.rows} tracker rows`)
}
