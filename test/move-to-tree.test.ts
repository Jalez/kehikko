import { afterAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { treeSwitched } from '../server/base/hostTree.ts'
import { Inbox } from '../server/inbox/inbox.ts'
import { TREE_ASK_SAYS, TREE_INBOX_MODULE, TREE_OFFER_ID, TREE_OFFER_SAYS, treeOfferDesk } from '../server/inbox/treeOffer.ts'
import { mcp, type Door } from '../server/mcp/mcp.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, projectById, type Project } from '../server/projects/projects.ts'
import { migrateSpaces } from '../server/projects/spaces.ts'

/**
 * `move_to_tree` (Jalez/kehikko#612): a project still in the layout from before the tree of spaces could only wait
 * for Kehikot's next start, and a module that met one (Journeys: one journey per epic) had no way to name. The door
 * moves it now — the same move as at start — or says why not; a `.kehikot` git tracks is shown to the person again,
 * never moved for them.
 */

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'kehikot-move-to-tree-')))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))
let made = 0

/** A project with host data in the layout from before the tree. */
function oldProject(): string {
  const dir = join(scratch, `p${(made += 1)}`)
  const host = join(dir, '.kehikot', 'host')
  mkdirSync(join(host, 'epics'), { recursive: true })
  writeFileSync(join(host, 'epics', 'catalog.json'), `${JSON.stringify({ slug: 'catalog', title: 'Catalog', parts: [{ id: 'tools', name: 'Tools' }] }, null, 2)}\n`)
  migrateSpaces(dir, () => {}, '2026-12-01')
  return dir
}

/** The host as the server wires it: a database, an Inbox, the offer's desk, and the door's tool through `mcp`. */
function host() {
  const db = open(':memory:')
  const inbox = new Inbox(db)
  const offer = treeOfferDesk({ inbox, projectById: (id) => projectById(db, id), changed: () => {}, by: 'Kehikot', log: () => {} })
  const door = { db, which: () => ({ ok: false, why: 'none' }), wake: () => {}, epicsChanged: () => {}, dispositionsChanged: () => {}, seen: async () => [], moveToTree: (project: Project) => offer.ask(project) } as unknown as Door
  const call = async (args: Record<string, unknown>): Promise<{ text: string; failed: boolean }> => {
    const reply = await mcp({ id: 1, method: 'tools/call', params: { name: 'move_to_tree', arguments: args } }, door, { name: 'kehikko', version: '0' })
    const result = (reply.body as { result: { content: { text: string }[]; isError?: boolean } }).result
    return { text: result.content.map((one) => one.text).join('\n'), failed: result.isError === true }
  }
  /* Known to the host without the move a press of Add a project makes, as a project Kehikot has not moved yet. */
  const known = (dir: string): Project => {
    const added = addProject(db, dir, undefined, false, false)
    if (!added.ok) throw new Error(added.why)
    return added.project
  }
  return { db, inbox, offer, call, known }
}

describe('move_to_tree', () => {
  test('a project Kehikot moves by itself is moved now, and asked again it says it is there already', async () => {
    const { call, known, db } = host()
    const dir = oldProject()
    const project = known(dir)
    expect(treeSwitched(dir)).toBe(false)
    expect(await call({ project: dir })).toEqual({ text: TREE_ASK_SAYS.moved(project.name), failed: false })
    expect(treeSwitched(dir)).toBe(true)
    expect(await call({ project: dir })).toEqual({ text: TREE_ASK_SAYS.already(project.name), failed: false })
    db.close()
  })

  test('a move Kehikot refuses is said with its reason, and nothing changes', async () => {
    const { call, known, db } = host()
    const dir = oldProject()
    /* A tree it cannot read: said as that, with what to do — not as "no space holds the epic catalog", which
       sent the person looking for an epic that every space file in fact held (at start it was only logged). */
    writeFileSync(join(dir, '.kehikot', 'host', 'spaces.json'), 'not json')
    known(dir)
    const said = await call({ project: dir })
    expect(said.failed).toBe(true)
    expect(said.text).toContain('was not moved into the tree of spaces: .kehikot/host/spaces.json will not read (it is not JSON)')
    expect(said.text).toContain('fix that file, or move it aside to have the tree made again from the epic files, then ask again')
    expect(said.text).not.toContain('no space holds the epic')
    expect(treeSwitched(dir)).toBe(false)
    /* Moved aside, as it says: asked again, it moves, the tree made again from the epic files. */
    renameSync(join(dir, '.kehikot', 'host', 'spaces.json'), join(dir, '.kehikot', 'host', 'spaces.json.broken'))
    expect(await call({ project: dir })).toMatchObject({ failed: false })
    expect(treeSwitched(dir)).toBe(true)
    expect(existsSync(join(dir, '.kehikot', 'spaces', 'catalog', 'spaces', 'tools'))).toBe(true)
    db.close()
  })

  test('the host folder from before protocol 2.2.0 is brought up first, as at start, and the project moves', async () => {
    const { call, known, db } = host()
    const dir = oldProject()
    /* A project Kehikot never started with: its host data still in `.kehikot/kehikko/`, and no spaces.json yet. */
    rmSync(join(dir, '.kehikot', 'host', 'spaces.json'))
    renameSync(join(dir, '.kehikot', 'host'), join(dir, '.kehikot', 'kehikko'))
    const project = known(dir)
    expect(await call({ project: dir })).toEqual({ text: TREE_ASK_SAYS.moved(project.name), failed: false })
    expect(treeSwitched(dir)).toBe(true)
    expect(existsSync(join(dir, '.kehikot', 'spaces', 'catalog', 'spaces', 'tools'))).toBe(true)
    db.close()
  })

  test('a .kehikot git tracks is never moved: the person’s Inbox line is shown again, back from Not now', async () => {
    const { call, known, offer, inbox, db } = host()
    const dir = oldProject()
    const git = (...args: string[]) => execFileSync('git', ['-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' })
    git('init', '-q')
    git('add', '-A')
    git('commit', '-qm', 'committed .kehikot')
    const project = known(dir)
    offer.say(project)
    expect(await offer.answer(project.id, TREE_OFFER_ID, TREE_OFFER_SAYS.choices.later)).toEqual({ ok: true, said: '' })
    expect(inbox.entry(project.id, TREE_INBOX_MODULE, TREE_OFFER_ID)?.dismissed).not.toBeNull()

    expect(await call({ project: dir })).toEqual({ text: TREE_ASK_SAYS.asked(project.name), failed: false })
    /* Where the button is, and how to take the person there (kehikko#743). */
    expect(TREE_ASK_SAYS.asked(project.name)).toContain('its button “Move it”')
    expect(TREE_ASK_SAYS.asked(project.name)).toContain('jump with inbox: { module: "kehikko.tree", id: "move-to-tree" }')
    expect(treeSwitched(dir)).toBe(false)
    const line = inbox.entry(project.id, TREE_INBOX_MODULE, TREE_OFFER_ID)
    expect(line?.label).toBe(TREE_OFFER_SAYS.label)
    expect(line?.dismissed).toBeNull()
    db.close()
  })

  test('with no project named and none of its own, it asks for one', async () => {
    const { call, db } = host()
    expect(await call({})).toMatchObject({ failed: true, text: expect.stringContaining('name one with project') })
    db.close()
  })
})
