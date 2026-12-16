/**
 * Who reads the EPIC FILES, and why that and not the tree of spaces.
 *
 * The epic files (`.kehikot/host/epics/<slug>.json`) are HOLDINGS: what is filed under an epic id, wherever the space
 * holding it now sits (`server/projects/spaces.ts`). They are NOT the list of spaces: a space moved up from a part has
 * no epic file and is at the top; a deep space has none at all; a renamed space is named in `spaces.json`. Asking the
 * files "is this space there?" or "what is it called?" is the bug the person found in a pin (it said a moved space was
 * gone) and that `test/space-resolution.test.ts` then found in the Inbox, its words and `set_my_place`.
 *
 * So every call of a reader of the files, outside the holdings module itself, is listed here with its reason, by file
 * and count. A new one fails `bun test` (`test/space-records-check.test.ts`) until it is either changed to read the
 * tree (`spaceTreeView`, `spaceNamed`, `relocate`) or listed here with why the FILE is what it means.
 *
 *   bun dev/space-records-check.ts
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const HOST = join(import.meta.dir, '..')

/** The readers of the epic files. */
export const READERS = ['listEpics', 'listEpicsView', 'epicsListAnswer', 'epicSlugs', 'readEpic', 'readEpics', 'readParts', 'partsListed'] as const

/** Where the files are read and why the files are what that place means. Count is the number of calls in the file. */
export const ALLOWED: Record<string, { calls: number; why: string }> = {
  'server/projects/holdings.ts': { calls: 4, why: 'the holdings module itself' },
  'server/projects/spaces.ts': { calls: 2, why: 'the tree is MADE from the files and spaces.json here' },
  'server/projects/spaceRoutes.ts': { calls: 2, why: 'passes the files to spaceTree, which merges them with spaces.json' },
  'server/projects/partsAsSpaces.ts': { calls: 3, why: 'the older parts.set words: an epic file’s own list of parts' },
  'server/projects/spaceLifecycle.ts': { calls: 1, why: 'restoring a deleted space puts back what its epic file held' },
  'server/answers/answers.ts': { calls: 3, why: 'epics.list / epics.get / parts for a module: the protocol’s methods ARE about the files' },
  'server/trackers/reading.ts': { calls: 3, why: 'refs are filed under an epic id (holdings), wherever its space sits' },
  'server/trackers/spaceRefs.ts': { calls: 2, why: 'refs filed under an epic and its parts (holdings)' },
  'server/trackers/checkouts.ts': { calls: 1, why: 'the repository an epic file names, per holding' },
  'server/mcp/tools/jump.ts': { calls: 2, why: 'older epic/parts arguments: the epic files UNIONED with the tree (#917); a moved part is still listed in its epic file, so it is accepted at its old epic too' },
  'server/agentsWiring.ts': { calls: 2, why: 'adoption: the repository each epic file names' },
  'server/server.ts': { calls: 1, why: 'step records are kept per epic file (holdings)' },
  'server/inboxWiring.ts': { calls: 1, why: 'the files only before the tree is read: `placeGone` trusts the tree when it has one' },
  'server/inbox/inboxText.ts': { calls: 1, why: 'names an epic id the tree does not have (an older place); the tree is asked first' },
  'server/agents/placeRoutes.ts': { calls: 1, why: 'settles an unplaced conversation on a project’s ONLY epic, never a check that a space exists' },
}

const CALL = new RegExp(`\\b(${READERS.join('|')})\\(`, 'g')

function sources(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...sources(path))
    else if (/\.(ts|tsx)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(path)
  }
  return out
}

/** Every file that calls a reader, with how many calls, outside its own definitions. */
export function callers(): Map<string, number> {
  const found = new Map<string, number>()
  for (const path of ['server', 'src'].flatMap((dir) => sources(join(HOST, dir)))) {
    const text = readFileSync(path, 'utf8')
    let calls = 0
    for (const line of text.split('\n')) {
      if (/^\s*(export\s+)?(async\s+)?(function|const)\s+(\w+)/.test(line) && READERS.some((one) => new RegExp(`(function|const)\\s+${one}\\b`).test(line))) continue
      if (/^\s*(\*|\/\/|\/\*)/.test(line)) continue
      calls += line.match(CALL)?.length ?? 0
    }
    if (calls) found.set(relative(HOST, path), calls)
  }
  return found
}

/** What is wrong: a file not listed, or more calls than listed. A listed file with FEWER calls is said too, so the list stays true. */
export function problems(): string[] {
  const out: string[] = []
  const found = callers()
  for (const [file, calls] of found) {
    const allowed = ALLOWED[file]
    if (!allowed) out.push(`${file} reads the epic files (${calls} call${calls === 1 ? '' : 's'}) and is not listed. Read the tree of spaces instead (spaceTreeView, spaceNamed, relocate), or list it in dev/space-records-check.ts with why the FILE is what it means.`)
    else if (calls !== allowed.calls) out.push(`${file} has ${calls} call${calls === 1 ? '' : 's'} of the epic-file readers; the list says ${allowed.calls}. ${calls > allowed.calls ? 'Read the tree for the new one, or say why the file is right and raise the count.' : 'Lower the count.'}`)
  }
  for (const file of Object.keys(ALLOWED)) if (!found.has(file)) out.push(`${file} is listed but no longer reads the epic files: take it off the list.`)
  return out
}

if (import.meta.main) {
  const said = problems()
  for (const one of said) console.log(one)
  console.log(said.length ? `space records: ${said.length} problem${said.length === 1 ? '' : 's'}.` : 'space records: every reader of the epic files is listed.')
  process.exit(said.length ? 1 : 0)
}
