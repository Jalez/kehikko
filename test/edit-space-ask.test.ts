import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'

import { call, type Door } from '../server/mcp/mcp.ts'
import { EDIT_SPACE_ASK_SAYS, editAskRefusal } from '../server/mcp/tools/editSpaceAsk.ts'
import { createCanvas, open } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'
import { editSpaces, spaceTree } from '../server/projects/spaces.ts'

/**
 * An edit_space call with no edit, or with one that is not an object, answers in words — what to pass, and that a client
 * holding an older list of this door's tools may have dropped it — instead of throwing "edit is not an Object".
 */

const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'kehikko-edit-ask-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

function standing() {
  const db = open(':memory:')
  const dir = join(root, `p${Math.random().toString(36).slice(2)}`)
  mkdirSync(dir)
  const added = addProject(db, dir, 'p')
  if (!added.ok) throw new Error(added.why)
  createCanvas(db, 'Main', added.project.id)
  editSpaces(added.project.path, { create: { parent: [], name: 'Auth' } })
  const door = { db, which: () => ({ ok: false, why: 'no page' }), wake: () => {}, epicsChanged: () => {}, dispositionsChanged: () => {}, seen: async () => [] } as unknown as Door
  return { dir, door }
}

describe('edit_space with no edit it can read', () => {
  test('no edit at all says which to pass, and to reconnect a client holding an older list', async () => {
    const { dir, door } = standing()
    expect(EDIT_SPACE_ASK_SAYS.none).toBe('No edit given (create, rename, describe, move or remove). If you passed one, your client holds an older list of this door’s tools: reconnect it.')
    expect(await call('edit_space', { project: dir }, door)).toEqual({ text: EDIT_SPACE_ASK_SAYS.none, failed: true })
    expect(await call('edit_space', { project: dir, describe: null }, door)).toEqual({ text: EDIT_SPACE_ASK_SAYS.none, failed: true })
  })

  test('an edit that is not an object is refused in words, never thrown', async () => {
    const { dir, door } = standing()
    for (const describe of ['Sign-in things', 5, ['auth']]) {
      expect(await call('edit_space', { project: dir, describe }, door)).toEqual({ text: EDIT_SPACE_ASK_SAYS.notObject('describe'), failed: true })
    }
    expect(spaceTree(dir).map((one) => one.id)).toEqual(['auth'])
  })

  test('a call naming an edit object goes on to the edit', () => {
    expect(editAskRefusal({ describe: { path: ['auth'], summary: 'Sign-in' } })).toBeNull()
    expect(editAskRefusal({ sections: { act: 'add', name: 'Now' } })).toBeNull()
    expect(editAskRefusal({ rename: { path: ['auth'], name: 'Auth' } })).toBeNull()
    /* A parent's swap of a sub-space's kehikko (#726) and the edits of a space's parents (#675) are edits too. */
    expect(editAskRefusal({ swap: { path: ['auth', 'login'], kehikko: { use: 'Review' } } })).toBeNull()
    for (const key of ['addParent', 'removeParent', 'rehome']) expect(editAskRefusal({ [key]: { path: ['auth'], parent: ['billing'] } })).toBeNull()
  })
})
