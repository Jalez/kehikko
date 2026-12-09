import { seedEpic } from './seedEpic.ts'
import { hostRoot } from '../server/base/hostData.ts'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SERVER_ASK_PATH, trackerReadingResult, type TrackerReading, type TrackerRow } from 'kehikot-module-protocol'
import { writeHoldings } from 'kehikot-module-protocol/serve'

import { answer } from '../server/answers/answers.ts'
import { serverAskDesk } from '../server/answers/serverAsk.ts'
import { call, type Door } from '../server/mcp/mcp.ts'
import { Openness } from '../server/page/open.ts'
import { createCanvas, open } from '../server/projects/canvases.ts'
import { editParts } from '../server/projects/holdings.ts'
import { addProject } from '../server/projects/projects.ts'
import type { Adapter, Wanted } from '../server/trackers/common.ts'
import { LOOK_CAP, loadReading, Trackers, type Asker } from '../server/trackers/reading.ts'
import { OLD_FILE, shelfDir } from '../server/trackers/shelf.ts'
import type { Source } from '../server/trackers/sources.ts'

/**
 * A ref an agent names leads only to reads of the project's own sources: its git remotes and what
 * `trackers.json` adds, nothing turned off. Never to a repository that nothing but the ref names,
 * however it is spelled, now or at a later scheduled read. What a space or a module's page names is
 * read as it always was. Every read here is recorded as the repository it was of.
 */

const START = Date.parse('2026-11-30T12:00:00.000Z')
const MIN = 60_000

let folder: string
let db: Database
let kehikko: number
beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-agent-refs-')))
  db = open(':memory:')
  const added = addProject(db, folder, 'p')
  if (!added.ok) throw new Error(added.why)
  kehikko = createCanvas(db, 'k', added.project.id).id
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

const file = (value: Record<string, unknown>) => {
  mkdirSync(hostRoot(folder), { recursive: true })
  writeFileSync(join(hostRoot(folder), 'trackers.json'), JSON.stringify({ version: 1, ...value }))
}
const epic = (refs: string[], slug = 'one') => {
  seedEpic(folder, slug, { slug, title: slug, steps: [{ title: 's', refs }] })
}

/** A project of `acme/widgets`, its tracker answering any item of any repository it is asked, and what it was asked, as `repo#n`. */
function setUp(remote = 'https://github.com/acme/widgets.git') {
  let clock = START
  const at = { remote, names: [] as string[], details: [] as string[], touched: [] as string[], updated: new Date(START).toISOString() }
  const adapter = (tracker: 'github' | 'gitlab'): Adapter => ({
    async list(source: Source) {
      at.touched.push(source.repo)
      return { ok: true as const, rows: [], notFound: [] }
    },
    async refs(source: Source, wanted: readonly Wanted[]) {
      const rows = wanted.map((w): TrackerRow => {
        const repo = w.repo ?? source.repo
        at.names.push(`${repo}#${w.number}`)
        at.touched.push(repo)
        return {
          ref: `${tracker === 'github' ? 'gh' : 'gl'}:${repo}#${w.number}`, tracker, host: source.host, repo, number: w.number, kind: w.kind ?? 'issue', state: 'open',
          title: `item ${w.number}`, url: `https://${source.host}/${repo}/issues/${w.number}`, labels: [], assignees: [], links: [], updatedAt: at.updated, readAt: new Date(clock).toISOString(),
        }
      })
      return { ok: true as const, rows, notFound: [] }
    },
    async detail(_source: Source, rows: readonly TrackerRow[]) {
      for (const row of rows) at.details.push(`${row.repo}#${row.number}`)
      return new Map(rows.map((r) => [r.ref, { body: `body of ${r.number}`, bodyClipped: false, files: [], filesClipped: false, readAt: new Date(clock).toISOString() }]))
    },
    async boards(source: Source) {
      at.touched.push(source.repo)
      return null
    },
  })
  const make = () =>
    new Trackers({
      run: async (argv) => (argv[0] === 'git' ? { code: 0, out: `origin\t${at.remote} (fetch)\n`, err: '' } : { code: 1, out: '', err: 'nothing runs here' }),
      adapters: { github: adapter('github'), gitlab: adapter('gitlab') },
      now: () => new Date(clock),
      log: () => {},
    })
  let trackers = make()
  const door = (): Door => ({
    db,
    which: () => new Openness().open(),
    wake: () => {},
    epicsChanged: () => {},
    dispositionsChanged: () => {},
    seen: async () => [],
    trackers,
    session: 'session-a-0000000000',
    now: () => clock,
  })
  const answered = (got: TrackerReading | { refused: string }) => {
    if ('refused' in got) throw new Error(got.refused)
    return got
  }
  return {
    at,
    trackers: () => trackers,
    /* A host going away writes what it held back (`quietWrites.ts`, on `exit`). */
    restart: async (meanwhile?: () => Promise<void>) => {
      trackers.flush()
      await trackers.ready(folder)
      await meanwhile?.()
      trackers = make()
      await trackers.ready(folder)
    },
    later: (ms: number) => (clock += ms),
    ask: (args: Record<string, unknown>) => call('read_tracker', { kehikko, ...args }, door()),
    /** The next scheduled read, and what it asked by name. */
    async read(): Promise<string[]> {
      clock += 15 * MIN
      at.names.length = 0
      at.details.length = 0
      at.touched.length = 0
      await trackers.refresh(folder, { space: [] }, 'schedule')
      return [...at.names].sort()
    },
    /** A module's page asking. */
    page: (refs: string[], detail: 'summary' | 'detail' = 'summary') => answered(trackers.get(folder, { refs }, detail)),
    server: async (scope: { refs: string[] } | { space: string[] }, detail: 'summary' | 'detail' = 'summary') => {
      const asker: Asker = { by: 'server', own: await trackers.own(folder) }
      return answered(trackers.get(folder, scope, detail, asker))
    },
    settle: () => new Promise((done) => setTimeout(done, 60)),
  }
}

describe('a ref an agent names, at the next scheduled read', () => {
  test('of another repository, spelled out: refused in words and never read, with or without text, alone or among several', async () => {
    const t = setUp()
    await t.read()
    for (const args of [
      { refs: ['gh:other/else#11'] },
      { refs: ['gh:other/else#11'], text: true },
      { refs: ['gh:other/else#11'], refresh: true },
      { refs: ['gh:Other/Else#11', 'gl:other/lab!3'] },
      { refs: ['gh:other/else#11', 'gh:other/else#12'], text: true },
    ]) {
      const said = await t.ask(args)
      expect(said.failed).toBe(true)
      expect(said.text).toContain('this project’s sources, so nothing')
      expect(said.text).toContain('set_tracker_source')
      for (const ref of args.text && args.refs.length === 1 ? [] : args.refs) expect(said.text).toContain(ref)
    }
    await t.settle()
    expect(t.at.names).toEqual([])
    expect(await t.read()).toEqual([])
    expect(t.at.touched).toEqual(['acme/widgets'])
    await t.restart()
    expect(await t.read()).toEqual([])
    expect(new Set(t.at.touched)).toEqual(new Set(['acme/widgets']))
  })

  test('a project nobody has read yet: the same', async () => {
    const t = setUp()
    expect((await t.ask({ refs: ['gh:other/else#11'] })).failed).toBe(true)
    expect((await t.ask({ refs: ['gh#1'] })).text).toContain('gh#1 (pending)')
    expect(await t.read()).toEqual(['acme/widgets#1'])
  })

  test('as a URL it is no ref here, so it is not read', async () => {
    const t = setUp()
    await t.read()
    const url = 'https://github.com/other/else/issues/11'
    expect((await t.ask({ refs: [url] })).text).toContain(`${url} (no-tracker)`)
    expect((await t.ask({ refs: [url], text: true })).text).toContain('It names no source this project reads')
    await t.ask({ refs: [url, 'gh#1'] })
    expect(await t.read()).toEqual(['acme/widgets#1'])
    expect(new Set(t.at.touched)).toEqual(new Set(['acme/widgets']))
  })

  test('several mixed: the project’s own are read, the rest refused by name', async () => {
    const t = setUp()
    await t.read()
    const said = await t.ask({ refs: ['gh#1', 'gh:other/else#11', 'gh:acme/widgets#2', 'gh:more/else#4'] })
    expect(said.failed).toBe(false)
    expect(said.text).toStartWith('Refused: gh:other/else#11, gh:more/else#4. Those repositories are not among this project’s sources')
    expect(said.text).toContain('Not in the reading: gh#1 (pending), gh:acme/widgets#2 (pending).')
    const text = await t.ask({ refs: ['gh#3', 'gh:other/else#11'], text: true })
    expect(text.text).toStartWith('Refused: gh:other/else#11. That repository is not one of this project’s sources')
    expect(text.text).toContain('gh#3 (pending)')
    expect(await t.read()).toEqual(['acme/widgets#1', 'acme/widgets#2', 'acme/widgets#3'])
    expect(t.at.details).toEqual(['acme/widgets#3'])
    expect((await t.ask({ refs: ['gh#3', 'gh#1'], text: true })).text).toContain('> body of 3')
  })

  test('an owner’s prefix is the project’s own; a repository beside it, or turned off under it, is not', async () => {
    const t = setUp()
    file({ owners: [{ tracker: 'github', repo: 'team/app-*' }], sources: [{ tracker: 'github', repo: 'team/app-two', off: true }, { tracker: 'github', repo: 'lone/repo', list: false }] })
    await t.read()
    const said = await t.ask({ refs: ['gh:Team/app-one#1', 'gh:team/else#2', 'gh:team/app-two#3', 'gh:lone/repo#4'] })
    expect(said.text).toContain('Refused: gh:team/else#2, gh:team/app-two#3.')
    expect(await t.read()).toEqual(['Team/app-one#1', 'lone/repo#4'])
    expect(t.at.touched).not.toContain('team/else')
    expect(t.at.touched).not.toContain('team/app-two')
  })

  test('a remote that is turned off is not the project’s', async () => {
    const t = setUp()
    await t.read()
    file({ sources: [{ tracker: 'github', repo: 'acme/widgets', off: true }, { tracker: 'github', repo: 'lone/repo' }] })
    expect((await t.ask({ refs: ['gh:acme/widgets#1', 'gh:acme/widgets#2'] })).failed).toBe(true)
    expect(await t.read()).toEqual([])
    expect(t.at.touched).not.toContain('acme/widgets')
  })

  test('kept while its source was the project’s: not read once the source is turned off, or removed', async () => {
    const t = setUp()
    for (const sources of [[{ tracker: 'github', repo: 'lone/repo', off: true }], []]) {
      file({ sources: [{ tracker: 'github', repo: 'lone/repo', list: false }] })
      await t.ask({ refs: ['gh:lone/repo#4', 'gh:lone/repo#5'], text: true })
      file({ sources })
      expect(await t.read()).toEqual([])
      expect(t.at.touched).not.toContain('lone/repo')
      t.trackers().sourcesChanged(folder, [t.at.remote])
      expect(await t.read()).toEqual([])
    }
    /* Nor is the one item read now, when its source goes while a read it waits behind runs. */
    file({ sources: [{ tracker: 'github', repo: 'lone/repo', list: false }] })
    const own = await t.trackers().own(folder)
    file({})
    t.trackers().get(folder, { refs: ['gh:lone/repo#9'] }, 'detail', { by: 'server', own })
    await t.settle()
    expect(t.at.names).toEqual([])
    /* A repository of the same name on another host is none of it. */
    t.at.remote = 'https://gitlab.corp.example/group/project.git'
    file({ sources: [{ tracker: 'gitlab', host: 'gitlab.com', repo: 'main/one', default: true }] })
    await t.ask({ refs: ['gl:group/project#1'] })
    await t.read()
    expect(t.at.names).toEqual(['group/project#1'])
    expect(t.at.touched.filter((one) => one === 'group/project')).toHaveLength(3)
  })
})

describe('what a space or a module’s page names', () => {
  test('a space’s ref is read as it was, and an agent asking that space reads nothing more', async () => {
    const t = setUp()
    epic(['gh:other/else#11', 'gh#1'])
    expect((await t.ask({ epic: 'one' })).text).toContain('gh:other/else#11 (pending)')
    expect(await t.read()).toEqual(['acme/widgets#1', 'other/else#11'])
    expect((await t.ask({ epic: 'one' })).text).toContain('item 11')
    /* And once the space names it no more, nothing the agent asked keeps it. */
    epic([])
    t.at.names.length = 0
    expect((await t.read()).filter((one) => one.startsWith('other'))).toEqual([])
    expect(t.at.touched).not.toContain('other/else')
  })

  test('an agent-named ref that a space also names: pending until the space’s read, then answered; its text is not read for the agent', async () => {
    const t = setUp()
    epic(['gh:other/else#11'])
    expect((await t.ask({ refs: ['gh:Other/else#11'] })).text).toContain('gh:Other/else#11 (pending)')
    expect(await t.read()).toEqual(['other/else#11'])
    expect((await t.ask({ refs: ['gh:other/else#11'] })).text).toContain('gh:other/else#11 issue open')
    const text = await t.ask({ refs: ['gh:other/else#11', 'gh#1'], text: true })
    expect(text.failed).toBe(false)
    expect(text.text).toContain('Refused: gh:other/else#11.')
    expect(text.text).toContain('Its text is not held yet')
    expect((await t.ask({ refs: ['gh:other/else#11'], text: true })).failed).toBe(true)
    await t.read()
    expect(t.at.details).toEqual(['acme/widgets#1'])
    /* Dropped by the space: the agent's asking does not go on reading it. */
    epic([])
    expect((await t.read()).filter((one) => one.startsWith('other'))).toEqual([])
    expect(t.at.touched).not.toContain('other/else')
  })

  test('a ref a module’s page names is read; an agent is answered it, text held included, and adds nothing', async () => {
    const t = setUp()
    await t.read()
    expect(t.page(['gh:other/else#11']).missing).toEqual([{ ref: 'gh:other/else#11', reason: 'pending' }])
    expect((await t.ask({ refs: ['gh:other/else#11'] })).text).toContain('(pending)')
    expect(await t.read()).toEqual(['other/else#11'])
    t.page(['gh:other/else#11'], 'detail')
    await t.settle()
    expect((await t.ask({ refs: ['gh:other/else#11'], text: true })).text).toContain('> body of 11')
    const two = await t.ask({ refs: ['gh:other/else#11', 'gh#1'], text: true })
    expect(two.text).toContain('> body of 11')
    expect(two.text).not.toContain('Refused')
    /* The item moves: its text as held is still answered, and the agent's asking does not have it read. */
    /* As a host going away keeps it (`flush`, on `exit`): the other repository's ref is the page's alone; the agent's own-source ref is kept apart. */
    t.trackers().flush()
    await t.trackers().ready(folder)
    const kept = (await loadReading(folder)).stored
    expect(kept.asked).toEqual(['gh:other/else#11'])
    expect(kept.agentAsked).toEqual(['gh#1'])
  })

  test('a space naming one item of a repository that is no source any more: only that item is read, and not its text for an agent', async () => {
    const t = setUp()
    epic(['gh:lone/repo#9'])
    file({ sources: [{ tracker: 'github', repo: 'lone/repo', list: false }] })
    await t.read()
    await t.ask({ refs: ['gh:lone/repo#4', 'gh:lone/repo#9'], text: true })
    expect(await t.read()).toContain('lone/repo#4')
    expect(t.at.details.sort()).toEqual(['lone/repo#4', 'lone/repo#9'])
    const own = await t.trackers().own(folder)
    file({})
    t.at.updated = new Date(START + 60 * MIN).toISOString()
    t.at.names.length = 0
    t.at.details.length = 0
    await t.trackers().refresh(folder, { space: [] }, 'press')
    expect(t.at.names).toEqual(['lone/repo#9'])
    expect(t.at.details).toEqual([])
    /* And a read of one item, asked for while the source was the project's. */
    t.trackers().get(folder, { refs: ['gh:lone/repo#5'] }, 'detail', { by: 'server', own })
    await t.settle()
    expect(t.at.names).toEqual(['lone/repo#9'])
  })

  test('a module names what an agent kept, and the source goes: it is still read for the module', async () => {
    const t = setUp()
    file({ sources: [{ tracker: 'github', repo: 'lone/repo', list: false }] })
    await t.ask({ refs: ['gh:lone/repo#4'] })
    expect(await t.read()).toEqual(['lone/repo#4'])
    expect(t.page(['gh:Lone/repo#4']).rows).toHaveLength(1)
    file({})
    t.at.names.length = 0
    await t.trackers().refresh(folder, { space: [] }, 'press')
    expect(t.at.names).toEqual(['Lone/repo#4'])
  })
})

describe('a module’s server, which cannot say who named a ref', () => {
  test('is held to the agent’s rule for refs, its detail included; its own sources’ one item is still read', async () => {
    const t = setUp()
    await t.read()
    expect((await t.server({ refs: ['gh:other/else#11', 'gh#1'] })).missing).toEqual([
      { ref: 'gh:other/else#11', reason: 'no-tracker' },
      { ref: 'gh#1', reason: 'pending' },
    ])
    await t.server({ refs: ['gh:other/else#12'] }, 'detail')
    await t.settle()
    expect(t.at.names).toEqual([])
    await t.server({ refs: ['gh#2'] }, 'detail')
    await t.settle()
    expect(t.at.details).toEqual(['acme/widgets#2'])
    expect(await t.read()).toContain('acme/widgets#1')
    expect(new Set(t.at.touched)).toEqual(new Set(['acme/widgets']))
    t.trackers().flush()
    await t.trackers().ready(folder)
    expect((await loadReading(folder)).stored.asked).toEqual([])
  })

  test('another repository’s item, pending for a space, spends none of the one-item budget', async () => {
    const t = setUp()
    const refs = Array.from({ length: LOOK_CAP }, (_, i) => `gh:other/else#${i + 1}`)
    await t.read()
    epic(refs)
    for (const ref of refs) expect((await t.server({ refs: [ref] }, 'detail')).missing).toEqual([{ ref, reason: 'pending' }])
    expect((await t.ask({ refs: ['gh#1'], text: true })).text).toStartWith('Read now')
    expect(t.at.names).toEqual(['acme/widgets#1'])
  })

  test('a space’s refs, its parts’ among them, are the space’s: read as its page’s asking has them read', async () => {
    const t = setUp()
    epic([])
    const part = editParts(folder, 'one', { add: { name: 'UI' } })
    writeHoldings(folder, 'kehikot.journeys', 'one', { [part.result.id!]: { documents: [], refs: ['gh:other/else#5'] } })
    /* Protocol 2.137.0: the space's scope is its subtree, so the part's ref is in it without being named. */
    expect((await t.server({ space: ['one'] })).missing).toEqual([{ ref: 'gh:other/else#5', reason: 'pending' }])
    expect(await t.read()).toEqual(['other/else#5'])
  })

  test('through /host/server-ask, where every tracker.get is asked so, and no other method is', async () => {
    const t = setUp()
    await t.read()
    const askers: unknown[] = []
    const { route } = serverAskDesk({
      known: () => true,
      originOf: async () => 'http://127.0.0.1:8060',
      may: () => true,
      projectAt: (path) => (path === folder ? folder : null),
      own: (root) => t.trackers().own(root),
      answer: (module, method, params, root, asker) => {
        askers.push([method, asker?.by])
        return answer(module, method, params, { knownModule: () => true, keep: () => {}, root, trackers: t.trackers(), asker, grants: { may: () => true } })
      },
      fetch: (async () => Response.json({ ok: true, minted: true })) as unknown as typeof fetch,
    })
    const ask = async (method: string, params: unknown) => {
      const request = new Request(`http://127.0.0.1:4170${SERVER_ASK_PATH}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ module: 'kehikot.kanban', pass: 'p'.repeat(40), project: folder, method, params }),
      })
      return ((await (await route(request, new URL(request.url)))!.json()) as { data: unknown }).data
    }
    expect(trackerReadingResult.parse(await ask('tracker.get', { refs: ['gh:other/else#11'] })).missing).toEqual([{ ref: 'gh:other/else#11', reason: 'no-tracker' }])
    await ask('tracker.columns', {})
    expect(askers).toEqual([['tracker.get', 'server'], ['tracker.columns', undefined]])
    expect(await t.read()).toEqual([])
    /* The server puts the question together so, and hands the answer what it is held to. */
    const wiring = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
    const desk = wiring.slice(wiring.indexOf('const serverAsk = serverAskDesk({'))
    expect(desk.slice(0, desk.indexOf('messages:'))).toContain('      asker: asker ?? null,\n')
  })
})

describe('a reading kept before agents’ refs were kept apart', () => {
  /** A reading of `gh:other/else#11`, its text too, in a file that does not say who named it. */
  async function older() {
    const t = setUp()
    await t.read()
    t.page(['gh:other/else#11', 'gh#1'], 'detail')
    await t.read()
    expect(t.at.details.sort()).toEqual(['acme/widgets#1', 'other/else#11'])
    /* Such a reading is the old single file: its rows as held (their text too), and no shelf yet. */
    await t.restart(async () => {
      const { agentAsked: _, agentDetailed: __, ...was } = (await loadReading(folder)).stored
      const shelf = shelfDir(folder)!
      writeFileSync(join(shelf, '..', OLD_FILE), JSON.stringify({ ...was, rows: t.trackers().rowsHeld(folder) }))
      rmSync(shelf, { recursive: true, force: true })
    })
    /* Moved since, so a read of it would show. */
    t.at.updated = new Date(START + 60 * MIN).toISOString()
    return t
  }

  test('another repository’s ref is read no more, and what is held of it is still answered, text included', async () => {
    const t = await older()
    for (let i = 0; i < 2; i += 1) {
      expect((await t.read()).filter((one) => one.startsWith('other'))).toEqual([])
      expect(t.at.touched).not.toContain('other/else')
      expect((await t.ask({ refs: ['gh:other/else#11'], text: true })).text).toContain('> body of 11')
    }
    /* Text the item has outgrown (it moved) is answered too, and asking for it does not have it read. */
    expect((await t.ask({ refs: ['gh:other/else#11', 'gh#1'], text: true })).text).toContain('> body of 11')
    expect((await t.read()).filter((one) => one.startsWith('other'))).toEqual([])
    /* Until its repository is turned off, which takes its rows with it. */
    file({ sources: [{ tracker: 'github', repo: 'other/else', off: true }] })
    await t.read()
    expect(t.trackers().rowsHeld(folder).some((row) => row.repo === 'other/else')).toBe(false)
  })

  test('a module’s page naming it has it read again', async () => {
    const t = await older()
    expect(t.page(['gh:Other/else#11']).rows).toHaveLength(1)
    await t.trackers().refresh(folder, { space: [] }, 'press')
    expect(t.at.touched.map((one) => one.toLowerCase())).toContain('other/else')
  })
})
