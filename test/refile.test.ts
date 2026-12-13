import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONVERSATIONS_FINDER, type ConversationPlace, type ServiceProvider } from 'kehikot-module-protocol'

import { AgentStarts } from '../server/agents/agentStarts.ts'
import { REFILE_ROUTES, Refiles, refileDesk, refiledStarts, spaceTargets, type RefileDeps } from '../server/agents/refile.ts'
import { PAGE_ONLY } from '../server/guard.ts'
import { call, mcp, type Door } from '../server/mcp/mcp.ts'
import { open } from '../server/projects/canvases.ts'
import { createEpic, editParts } from '../server/projects/holdings.ts'
import { addProject, projectById, type Project } from '../server/projects/projects.ts'
import { spaceTreeView } from '../server/projects/spaces.ts'
import { ensureDoorPlaces, openSession, type Here } from '../server/messages/doorPlaces.ts'
import { REFILE_WAYS, refileRefusal } from '../src/shared/refile.ts'
import type { Entry } from '../src/shared/inbox.ts'
import type { ParentCaller } from '../src/shared/orchestrator.ts'

/**
 * A session filed in the wrong space is moved (Jalez/kehikko#817): by itself (`set_my_place`), by its parent space's
 * conversation (`move_session`), or by the person ("Move to space…", `/host/sessions/move`). The record is its
 * module's, asked with `conversations.finder`'s `bring`; the runs the host started for it follow.
 */

const MODULE = 'kehikot.example-agent'
const SESSION = '11111111-1111-4111-8111-111111111111'

let db: Database
let folder: string
let project: Project
let other: Project
/** The module's record: where each session is filed, by its space path ('' for Root). */
let record: Map<string, string>
/** What the module was asked to bring. */
let asked: { session: string; to: ConversationPlace | null; from: ConversationPlace | null }[]
/** The Inbox's open entries of the project. */
let entries: Entry[]
let changed: number[]

const keyOf = (place: ConversationPlace | null): string | null => {
  if (!place) return null
  if (place.space && place.space.length) return place.space.join('/')
  if (!place.epic) return ''
  return place.parts.length === 1 ? `${place.epic}/${place.parts[0]}` : place.epic
}

const provider: ServiceProvider = { module: MODULE, name: 'Example', placed: null, descriptor: { name: 'Example', program: 'Example CLI', find: '/api/conversations/find', bring: '/api/conversations/bring' } }

function deps(): RefileDeps {
  return {
    providers: (service) => (service === CONVERSATIONS_FINDER ? [provider] : []),
    /* The module's bring: a compare-and-set of the session's place. */
    post: async (_module, _path, body) => {
      const ask = body as { session: string; to: ConversationPlace | null; from: ConversationPlace | null }
      asked.push(ask)
      if (!record.has(ask.session)) return { outcome: 'no-such-session', place: null, resumed: false, why: '' }
      const now = record.get(ask.session)!
      if (now !== keyOf(ask.from)) {
        const space = now ? now.split('/') : []
        return { outcome: 'elsewhere', place: { epic: space[0] ?? null, parts: space.slice(1, 2), kehikko: null, ...(space.length ? { space } : {}) }, resumed: false, why: '' }
      }
      record.set(ask.session, keyOf(ask.to) ?? '')
      return { outcome: 'brought', place: ask.to, resumed: false, why: '' }
    },
    tree: (root) => spaceTreeView(root),
    entries: () => entries,
    kehikkoOf: () => null,
    refiled: (id, module, session, space) => refiledStarts(db, id, module, session, space),
    nameOf: () => 'Example',
    changed: (id) => changed.push(id),
  }
}

function entryAt(space: string[]): Entry {
  return {
    module: MODULE,
    name: 'Example',
    id: `session:${SESSION}`,
    state: 'working',
    label: 'Building the 3D model',
    place: { epic: space[0] ?? null, parts: space.slice(1, 2), ...(space.length ? { space } : {}) } as Entry['place'],
    priority: 'normal',
    refs: [],
    session: SESSION,
    entered: 1,
    opened: 1,
    closed: null,
    how: null,
    seen: null,
    dismissed: null,
    origin: 'module',
  } as unknown as Entry
}

/** A run the host started for the session, filed in `space`. */
function runIn(space: string): void {
  db.query(
    `insert into agent_starts (project, module, asker_module, asker_session, agent, agent_name, title, same, place, folder, outcome, at, conversation, space)
     values (?, 'kehikko', null, null, ?, 'Example', 'a run', 'same', null, ?, 'started', 1, ?, ?)`,
  ).run(project.id, MODULE, folder, SESSION, space)
}

const spaceOfRun = (): string | null => db.query<{ space: string | null }, []>('select space from agent_starts').get()?.space ?? null

beforeEach(() => {
  db = open(':memory:')
  ensureDoorPlaces(db)
  folder = realpathSync(mkdtempSync(join(tmpdir(), 'refile-')))
  const added = addProject(db, folder, 'kollekti')
  if (!added.ok) throw new Error(added.why)
  project = projectById(db, added.project.id)!
  createEpic(folder, { title: 'Cleaning up permissions', slug: 'permissions' })
  createEpic(folder, { title: 'Hippos 3D', slug: 'hippos-3d' })
  editParts(folder, 'permissions', { add: { name: 'Roles' } })
  editParts(folder, 'hippos-3d', { add: { name: 'Model' } })
  const second = realpathSync(mkdtempSync(join(tmpdir(), 'refile-other-')))
  const two = addProject(db, second, 'elsewhere')
  if (!two.ok) throw new Error(two.why)
  other = projectById(db, two.project.id)!
  /* The host's record of runs, where a moved session's runs follow it. */
  new AgentStarts(db)
  record = new Map([[SESSION, 'permissions/roles']])
  asked = []
  entries = [entryAt(['permissions', 'roles'])]
  changed = []
})

afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
  rmSync(other.path, { recursive: true, force: true })
})

describe('who may move a session where (refileRefusal)', () => {
  test('the session itself and the person: anywhere in the project', () => {
    expect(refileRefusal({ by: 'self' }, ['permissions'], ['hippos-3d'])).toBeNull()
    expect(refileRefusal({ by: 'person' }, null, [])).toBeNull()
  })

  test('a parent: only from and to spaces strictly below its own', () => {
    expect(refileRefusal({ by: 'parent', space: [] }, ['permissions', 'roles'], ['hippos-3d'])).toBeNull()
    expect(refileRefusal({ by: 'parent', space: ['permissions'] }, ['permissions', 'roles'], ['hippos-3d'])).toContain('is not below your space (permissions)')
    expect(refileRefusal({ by: 'parent', space: ['permissions'] }, ['hippos-3d'], ['permissions', 'roles'])).toContain('That session is not below your space')
    /* Its own space is not below it: a parent's powers reach strictly below. */
    expect(refileRefusal({ by: 'parent', space: ['permissions'] }, ['permissions', 'roles'], ['permissions'])).toContain('not below your space')
    expect(refileRefusal({ by: 'parent', space: ['permissions'] }, ['hippos-3d'], ['permissions', 'roles'])).toContain(REFILE_WAYS)
  })
})

describe('Refiles.move: the module is asked, the runs follow', () => {
  test('the session itself moves to an existing space; its run follows', async () => {
    runIn('permissions/roles')
    const moved = await new Refiles(deps()).move({ project, module: MODULE, session: SESSION, to: ['hippos-3d'], who: { by: 'self' }, from: { epic: 'permissions', parts: ['roles'], kehikko: null } })
    expect(moved).toMatchObject({ ok: true, to: ['hippos-3d'] })
    if (moved.ok) expect(moved.said).toContain('Hippos 3D (hippos-3d)')
    expect(record.get(SESSION)).toBe('hippos-3d')
    expect(spaceOfRun()).toBe('hippos-3d')
    expect(changed).toEqual([project.id])
  })

  test('a space the project does not have is refused, and the module is not asked', async () => {
    const moved = await new Refiles(deps()).move({ project, module: MODULE, session: SESSION, to: ['nowhere'], who: { by: 'self' } })
    expect(moved).toMatchObject({ ok: false })
    if (!moved.ok) expect(moved.why).toContain('has no space nowhere')
    expect(asked).toEqual([])
  })

  test('filed by a path the host no longer knows: the module says where, the rule judges it, and it is asked once more', async () => {
    /* The host last heard it at permissions; the module has it at permissions/roles. */
    const moved = await new Refiles(deps()).move({ project, module: MODULE, session: SESSION, to: ['hippos-3d', 'model'], who: { by: 'self' }, from: { epic: 'permissions', parts: [], kehikko: null } })
    expect(moved.ok).toBe(true)
    expect(asked.length).toBe(2)
    expect(record.get(SESSION)).toBe('hippos-3d/model')
  })

  test('a parent at Root moves a session of its subtree, read from its Inbox entries', async () => {
    const moved = await new Refiles(deps()).move({ project, module: MODULE, session: SESSION, to: ['hippos-3d'], who: { by: 'parent', space: [] } })
    expect(moved.ok).toBe(true)
    expect(asked[0]!.from).toMatchObject({ epic: 'permissions', parts: ['roles'] })
    expect(record.get(SESSION)).toBe('hippos-3d')
  })

  test('a parent cannot move a session out of its subtree, nor one outside it; nothing is asked', async () => {
    const out = await new Refiles(deps()).move({ project, module: MODULE, session: SESSION, to: ['hippos-3d'], who: { by: 'parent', space: ['permissions'] } })
    expect(out).toMatchObject({ ok: false })
    const foreign = await new Refiles(deps()).move({ project, module: MODULE, session: SESSION, to: ['permissions', 'roles'], who: { by: 'parent', space: ['hippos-3d'] } })
    expect(foreign).toMatchObject({ ok: false })
    expect(asked).toEqual([])
    expect(record.get(SESSION)).toBe('permissions/roles')
  })

  test('a session with no entry open here cannot be found by a parent or the person', async () => {
    entries = []
    const moved = await new Refiles(deps()).move({ project, module: MODULE, session: SESSION, to: ['hippos-3d'], who: { by: 'person' } })
    expect(moved).toMatchObject({ ok: false })
    if (!moved.ok) expect(moved.why).toContain('has no session')
  })

  test('a module that cannot file sessions says the ways', async () => {
    const moved = await new Refiles({ ...deps(), providers: () => [] }).move({ project, module: MODULE, session: SESSION, to: ['hippos-3d'], who: { by: 'person' } })
    expect(moved).toMatchObject({ ok: false })
    if (!moved.ok) expect(moved.why).toContain(REFILE_WAYS)
  })
})

describe('the person’s "Move to space…" (/host/sessions/move)', () => {
  test('is the page’s alone', () => {
    expect(PAGE_ONLY).toContain(REFILE_ROUTES.move.path)
    expect(PAGE_ONLY).not.toContain(REFILE_ROUTES.movable.path)
  })

  test('lists the module’s sessions with where they are, and every space; the move goes through the module', async () => {
    runIn('permissions/roles')
    const desk = refileDesk({ db, refiles: new Refiles(deps()), tree: (root) => spaceTreeView(root) })
    const listed = await desk.route(new Request(`http://127.0.0.1/host/sessions/movable?project=${project.id}&module=${MODULE}`), new URL(`http://127.0.0.1/host/sessions/movable?project=${project.id}&module=${MODULE}`))
    const body = (await listed!.json()) as { sessions: { session: string; label: string; where: string; space: string[] }[]; spaces: { ids: string[] }[] }
    expect(body.sessions).toEqual([expect.objectContaining({ session: SESSION, label: 'Building the 3D model', space: ['permissions', 'roles'], where: 'Cleaning up permissions › Roles' })])
    expect(body.spaces.map((one) => one.ids.join('/'))).toEqual(['', 'permissions', 'permissions/roles', 'hippos-3d', 'hippos-3d/model'])
    const url = new URL('http://127.0.0.1/host/sessions/move')
    const moved = await desk.route(new Request(url, { method: 'POST', body: JSON.stringify({ project: project.id, module: MODULE, session: SESSION, space: ['hippos-3d'] }) }), url)
    expect(await moved!.json()).toMatchObject({ ok: true })
    expect(record.get(SESSION)).toBe('hippos-3d')
    expect(spaceOfRun()).toBe('hippos-3d')
  })

  test('spaceTargets lists Root first, then every space in tree order', () => {
    expect(spaceTargets(spaceTreeView(folder)).map((one) => one.names.join(' › '))).toEqual(['', 'Cleaning up permissions', 'Cleaning up permissions › Roles', 'Hippos 3D', 'Hippos 3D › Model'])
  })
})

/* ---- the door ---- */

const hereAt = (space: string[], at: Project = project): Here => ({
  token: 'tttttttttttttttttttttttttttttttt',
  via: 'token',
  module: MODULE,
  conversation: SESSION,
  project: at,
  epic: space[0] ?? null,
  parts: space.slice(1, 2),
  key: null,
  canvas: null,
  space,
})

function doorWith(here: Here, caller: ParentCaller = { role: 'none' }): Door {
  const refiles = new Refiles(deps())
  return {
    db,
    which: () => ({ ok: false, why: 'no page' }),
    watched: () => [],
    wake: () => {},
    epicsChanged: () => {},
    dispositionsChanged: () => {},
    seen: async () => [],
    here,
    session: openSession(db, 'test'),
    places: { open: () => 'x', bind: () => null },
    refile: refiles,
    orchestration: {
      who: () => caller,
      startInSpace: async () => ({ text: '', failed: true }),
      watch: () => ({ text: '', failed: true }),
      readOrchestration: async () => ({ text: '', failed: true }),
      closeRun: () => ({ text: '', failed: true }),
      cancelStart: () => ({ text: '', failed: true }),
    },
  } as unknown as Door
}

const tool = async (name: Parameters<typeof call>[0], door: Door, args: Record<string, unknown>) => {
  const reply = await mcp({ id: 1, method: 'tools/call', params: { name, arguments: args } }, door, { name: 'kehikko', version: 't' })
  const result = (reply.body as { result: { content: { text: string }[]; isError?: boolean } }).result
  return { text: result.content[0]!.text, failed: result.isError === true }
}

describe('set_my_place re-files a session its module placed', () => {
  test('to an existing space of its project: the module moves it, the run follows', async () => {
    runIn('permissions/roles')
    const said = await tool('set_my_place', doorWith(hereAt(['permissions', 'roles'])), { space: ['hippos-3d'] })
    expect(said.failed).toBe(false)
    expect(said.text).toContain('Moved.')
    expect(record.get(SESSION)).toBe('hippos-3d')
    expect(spaceOfRun()).toBe('hippos-3d')
  })

  test('never into another project', async () => {
    const said = await tool('set_my_place', doorWith(hereAt(['permissions', 'roles'])), { project: other.path, space: [] })
    expect(said.failed).toBe(true)
    expect(said.text).toContain('cannot be filed in another project')
    expect(record.get(SESSION)).toBe('permissions/roles')
  })

  test('a space the project does not have is refused', async () => {
    const said = await tool('set_my_place', doorWith(hereAt(['permissions', 'roles'])), { space: 'nowhere' })
    expect(said.failed).toBe(true)
    expect(said.text).toContain('Nothing was moved.')
    expect(asked).toEqual([])
  })

  test('a host that cannot ask the module says the three ways', async () => {
    const door = { ...doorWith(hereAt(['permissions', 'roles'])), refile: undefined } as Door
    const said = await tool('set_my_place', door, { space: ['hippos-3d'] })
    expect(said.failed).toBe(true)
    expect(said.text).toContain(REFILE_WAYS)
  })
})

describe('move_session: a parent space’s conversation moves a session of its subtree', () => {
  test('Root moves a session from one top-level space to another', async () => {
    const door = doorWith(hereAt([]), { role: 'parent', project: project.id, parent: 1, space: [], on: true })
    const said = await tool('move_session', door, { module: MODULE, session: SESSION, space: 'hippos-3d' })
    expect(said).toMatchObject({ failed: false })
    expect(record.get(SESSION)).toBe('hippos-3d')
  })

  test('a parent of one space cannot move a session out of its subtree', async () => {
    const door = doorWith(hereAt(['permissions']), { role: 'parent', project: project.id, parent: 1, space: ['permissions'], on: true })
    const said = await tool('move_session', door, { module: MODULE, session: SESSION, space: ['hippos-3d'] })
    expect(said.failed).toBe(true)
    expect(said.text).toContain('not below your space')
    expect(record.get(SESSION)).toBe('permissions/roles')
  })

  test('a conversation that is no parent is told which way is its', async () => {
    const said = await tool('move_session', doorWith(hereAt(['permissions', 'roles'])), { module: MODULE, session: SESSION, space: ['hippos-3d'] })
    expect(said.failed).toBe(true)
    expect(said.text).toContain(REFILE_WAYS)
  })

  test('takes no project: a session is never moved into another one', async () => {
    const door = doorWith(hereAt([]), { role: 'parent', project: project.id, parent: 1, space: [], on: true })
    const said = await tool('move_session', door, { module: MODULE, session: SESSION, space: [], project: other.path })
    expect(said.failed).toBe(true)
    expect(record.get(SESSION)).toBe('permissions/roles')
  })
})

describe('the Container menu offers “Move to space…”', () => {
  test('for a module with a session open in the Inbox, and in its place in the menu’s order', async () => {
    const { frameEntriesOf } = await import('../src/canvas/FrameMenu.tsx')
    const { FRAME_ENTRIES, FRAME_SAID } = await import('../src/host/headerOffer.ts')
    const parts = { module: MODULE, name: 'Example', agent: undefined, onTools: () => {}, prompted: false, onPrompts: () => {} } as unknown as Parameters<typeof frameEntriesOf>[0]
    expect(frameEntriesOf(parts)).not.toContain('move')
    expect(frameEntriesOf({ ...parts, move: { onMove: () => {} } })).toContain('move')
    expect(FRAME_ENTRIES.indexOf('move')).toBe(FRAME_ENTRIES.indexOf('messages') + 1)
    expect(FRAME_SAID.move).toBe('move a session to a space')
  })
})
