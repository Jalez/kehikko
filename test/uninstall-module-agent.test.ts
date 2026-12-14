import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Inbox } from '../server/inbox/inbox.ts'
import { inboxDesk } from '../server/inbox/inboxRoutes.ts'
import type { Here } from '../server/messages/doorPlaces.ts'
import { call, type Door } from '../server/mcp/mcp.ts'
import { AgentUninstalls, namesModule, UNINSTALL_CHOICES, UNINSTALLS_MODULE, uninstalledId } from '../server/modules/agentUninstalls.ts'
import type { UninstallOutcome } from '../server/modules/uninstall.ts'
import { createCanvas, editCanvas, open, type Placement } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'
import { isHostQuestion } from '../src/shared/hostIds.ts'

/**
 * `uninstall_module` (Jalez/kehikko#693): an agent uninstalls a module on the person's quoted word, through the same
 * Uninstall as the press; it refuses Kehikot itself and a module on its kehikko the words do not name, never stops a
 * process Kehikot did not start (it names it instead), and the person's Inbox marks it with Reinstall.
 */

const FLOWS = 'kehikot.flows'
const PAPER = 'kehikot.paper'
const NAMES: Record<string, string> = { [FLOWS]: 'Flows', [PAPER]: 'Paper' }

let db: Database
let folder: string
let registry: string
let project: number
let inbox: Inbox
let registered: Set<string>
let uninstalls: Array<[string, string]>
let installs: string[]
let refusal: UninstallOutcome | null
let own: string | undefined
let desk: AgentUninstalls

beforeEach(() => {
  db = open(':memory:')
  folder = mkdtempSync(join(tmpdir(), 'kehikko-693-agent-'))
  registry = join(folder, 'modules')
  const added = addProject(db, folder, 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project.id
  inbox = new Inbox(db)
  registered = new Set([FLOWS, PAPER])
  uninstalls = []
  installs = []
  refusal = null
  own = undefined
  desk = new AgentUninstalls({
    db,
    inbox,
    changed: () => undefined,
    where: () => [project],
    registered: async () => [...registered].map((id) => ({ id, name: NAMES[id] ?? id })),
    uninstall: async (id, by) => {
      uninstalls.push([id, by])
      if (refusal) return refusal
      registered.delete(id)
      return { ok: true, id, name: NAMES[id]!, removed: [], left: [], freed: 0, said: `${NAMES[id]} is uninstalled.`, url: 'http://127.0.0.1:21359', ...(own ? { own } : {}) }
    },
    install: async (id) => {
      installs.push(id)
      registered.add(id)
      return { ok: true }
    },
    registry,
    registryChanged: () => undefined,
  })
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

const door = (over: Partial<Door> = {}): Door =>
  ({
    db,
    which: () => ({ ok: false, why: 'none open' }),
    wake: () => {},
    epicsChanged: () => {},
    dispositionsChanged: () => {},
    seen: async () => [],
    inbox,
    uninstalls: { desk, nameOf: (id: string) => (id === 'kehikot.claude' ? 'Claude' : id) },
    ...over,
  }) as unknown as Door

/** A conversation on a kehikko holding these modules. */
function on(placed: string[]): Here {
  const made = createCanvas(db, 'Wide', project)
  editCanvas(db, made.id, { placements: placed.map((i, n) => ({ i, x: n * 6, y: 0, w: 6, h: 10, wish: 10 })) as Placement[] })
  const canvas = { id: made.id, name: 'Wide', placements: placed.map((i) => ({ i })) }
  return { token: 't', via: 'token', module: 'kehikot.claude', conversation: 'c1', project: { id: project, path: folder, name: 'thesis' }, epic: null, parts: [], key: null, canvas } as unknown as Here
}

const items = () => inbox.open(project).filter((one) => one.module === UNINSTALLS_MODULE)
const uninstall = (args: Record<string, unknown>, over: Partial<Door> = {}) => call('uninstall_module', args, door(over))

describe('uninstall_module, done', () => {
  test('on the person’s quoted word: the same Uninstall, marked in their Inbox as the agent’s act, with Reinstall', async () => {
    const out = await uninstall({ module: FLOWS, request: 'remove Flows, it is retired' }, { here: on([PAPER]) })
    expect(out.failed).toBe(false)
    expect(out.text).toContain('Flows is uninstalled.')
    expect(uninstalls).toEqual([[FLOWS, 'Claude’s conversation on the person’s word']])
    expect(items()).toHaveLength(1)
    const item = items()[0]!
    expect(item.label).toBe('Claude’s conversation uninstalled Flows')
    expect(item.question!.text).toContain('on your word: “remove Flows, it is retired”')
    expect(item.question!.choices).toEqual([UNINSTALL_CHOICES.yes, UNINSTALL_CHOICES.no])
    expect(item.id).toBe(uninstalledId(1))
    expect(isHostQuestion(item, 'answer')).toBe(true)
  })

  test('an old roadmap.* id is the same module', async () => {
    const out = await uninstall({ module: 'roadmap.flows', request: 'please uninstall flows' })
    expect(out.failed).toBe(false)
    expect(uninstalls[0]![0]).toBe(FLOWS)
  })
})

describe('uninstall_module, refused', () => {
  test('Kehikot itself', async () => {
    const out = await uninstall({ module: 'kehikko', request: 'uninstall kehikko' })
    expect(out).toMatchObject({ failed: true })
    expect(out.text).toContain('Kehikot itself is not uninstalled by an agent.')
    expect(uninstalls).toEqual([])
  })

  test('without the person’s words, or a module not registered', async () => {
    expect((await uninstall({ module: FLOWS })).text).toContain('needs request')
    expect((await uninstall({ module: 'kehikot.nothing', request: 'remove nothing' })).text).toContain('is not registered on this computer')
    expect(uninstalls).toEqual([])
  })

  test('a module on the conversation’s kehikko unless the person named it', async () => {
    const here = on([FLOWS])
    const vague = await uninstall({ module: FLOWS, request: 'clean up the retired stuff' }, { here })
    expect(vague.failed).toBe(true)
    expect(vague.text).toContain('the person’s words do not name it')
    expect(uninstalls).toEqual([])
    expect((await uninstall({ module: FLOWS, request: 'uninstall Flows' }, { here })).failed).toBe(false)
  })

  test('a process Kehikot did not start is never stopped: its pid and folder come back for the person', async () => {
    refusal = {
      ok: false,
      status: 409,
      why: 'Flows answers at http://127.0.0.1:21359 and Kehikot did not start it: it is process 4242 (node vite --force), running from /work/kehikko-flows. Stop it there, then press Uninstall again. Nothing was removed.',
      answerer: { pid: 4242, port: 21359, command: 'node vite --force', cwd: '/work/kehikko-flows', inDir: true },
    }
    const out = await uninstall({ module: FLOWS, request: 'remove Flows' })
    expect(out.failed).toBe(true)
    expect(out.text).toContain('process 4242')
    expect(out.text).toContain('/work/kehikko-flows')
    expect(out.text).toContain('Kehikot does not stop a process it did not start, and neither does this tool')
    expect(items()).toEqual([])
  })

  test('names: by name, by id or by the id’s last part', () => {
    expect(namesModule('get rid of flows please', FLOWS, 'Flows')).toBe(true)
    expect(namesModule('remove kehikot.flows', FLOWS, 'Flows')).toBe(true)
    expect(namesModule('remove the old one', FLOWS, 'Flows')).toBe(false)
  })
})

describe('uninstall_module, undone', () => {
  const pressing = () =>
    inboxDesk({
      inbox,
      pathOf: (id) => (id === project ? folder : undefined),
      changed: () => undefined,
      hostAnswer: (_project, entry, text) => (entry.module === UNINSTALLS_MODULE ? desk.answer(entry, text) : null),
    })
  const press = async (choice: number) => {
    const url = new URL('/host/inbox/answer', 'http://127.0.0.1:4180')
    const body = { project, module: UNINSTALLS_MODULE, item: uninstalledId(1), choice, pressed: true }
    const response = await pressing().route(new Request(url, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }), url)
    return { status: response!.status, body: (await response!.json()) as Record<string, unknown> }
  }

  test('Reinstall installs it again from its list, and the item goes', async () => {
    await uninstall({ module: FLOWS, request: 'remove Flows' })
    expect((await press(0)).status).toBe(200)
    expect(installs).toEqual([FLOWS])
    expect(items()).toEqual([])
  })

  test('Reinstall of one that ran from the person’s folder writes its registration back as it was', async () => {
    own = '/work/kehikko-flows'
    await uninstall({ module: FLOWS, request: 'remove Flows' })
    expect((await press(0)).status).toBe(200)
    expect(installs).toEqual([])
    expect(JSON.parse(readFileSync(join(registry, `${FLOWS}.json`), 'utf8'))).toEqual({ url: 'http://127.0.0.1:21359', dir: own })
    expect(items()).toEqual([])
  })

  test('Keep it uninstalled lets the item go and reinstalls nothing', async () => {
    await uninstall({ module: FLOWS, request: 'remove Flows' })
    expect((await press(1)).status).toBe(200)
    expect(installs).toEqual([])
    expect(items()).toEqual([])
  })
})
