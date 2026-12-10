import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'bun:test'
import { SHARES_MEANS, linkKey } from 'kehikot-module-protocol'

import { SpaceMap } from '../server/answers/spaceMap.ts'
import { call, type Door } from '../server/mcp/mcp.ts'
import { ORCHESTRATOR_TOOLS } from '../server/mcp/orchestratorGuard.ts'
import { toolList } from '../server/mcp/registry.ts'
import { LINK_SPACES_SAYS } from '../server/mcp/tools/linkSpaces.ts'
import type { Here } from '../server/messages/doorPlaces.ts'
import { createCanvas, open as openDb } from '../server/projects/canvases.ts'
import { LinkMarks } from '../server/projects/linkMarks.ts'
import { addProject } from '../server/projects/projects.ts'
import { editSpaceLinks, readSpaceLinks } from '../server/projects/spaceLinks.ts'

/**
 * `link_spaces` on the kehikko door (restored after d63a2e73 took it with the host's own map): the links between spaces
 * are the host's data, and a map only draws them. An agent links any two spaces at any depth — under different parents
 * too — with `why`, through `SpaceMap.byAgent`, the same edit a module's server asks with `spaces.link`: signed as the
 * agent's, marked with its why, held for a stopped parent's tree, logged for a parent, never removing the person's link.
 */

const root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-link-spaces-')))
afterAll(() => rmSync(root, { recursive: true, force: true }))

const TOKEN = 't'.repeat(32)
const AUTH = { slug: 'auth', title: 'Auth', parts: [{ id: 'login', name: 'Login' }, { id: 'store', name: 'Session store' }] }
const CI = { slug: 'ci', title: 'CI', parts: [{ id: 'release', name: 'Release' }] }

let made = 0
function standing(held: string | null = null) {
  const dir = join(root, `p${(made += 1)}`)
  mkdirSync(join(dir, '.kehikot', 'host', 'epics'), { recursive: true })
  for (const [slug, body] of Object.entries({ auth: AUTH, ci: CI })) writeFileSync(join(dir, '.kehikot', 'host', 'epics', `${slug}.json`), `${JSON.stringify(body, null, 2)}\n`)
  const db = openDb(':memory:')
  const added = addProject(db, dir, 'Thesis', true)
  if (!added.ok) throw new Error(added.why)
  const project = added.project
  createCanvas(db, 'Main', project.id)
  const logged: { from: readonly string[]; to: readonly string[]; kind: string }[] = []
  const map = new SpaceMap({
    db,
    entries: () => [],
    nameOf: (module) => (module === 'kehikot.claude' ? 'Claude' : module),
    mapChanged: () => {},
    paces: new Map(),
    parentRefusal: () => held,
    linkedBy: (_here, link) => void logged.push(link),
  })
  const here: Here = { token: TOKEN, via: 'token', module: 'kehikot.claude', conversation: 'c1', project, epic: null, parts: [], key: null, canvas: null, space: ['auth'] }
  const door = (placed: Here | null = here): Door =>
    ({
      db,
      here: placed,
      which: () => ({ ok: false, why: 'no page' }),
      wake: () => {},
      epicsChanged: () => {},
      dispositionsChanged: () => {},
      seen: async () => [],
      spaceLinks: {
        links: (at: string) => map.links(at),
        edit: (p: never, raw: unknown, who: never) => map.edit(p, raw, who),
        byAgent: (p: never, params: never, who: never, at: Here | null) => map.byAgent(p, params, who, at),
      },
    }) as unknown as Door
  const linksOf = () => {
    const read = readSpaceLinks(dir)
    return read.ok ? read.file.links : []
  }
  return { db, dir, project, door, logged, linksOf }
}

describe('link_spaces', () => {
  test('is on the door, and the guard knows it as a change', () => {
    const tool = toolList().find((one) => one.name === 'link_spaces')
    expect(tool?.inputSchema.required).toEqual(['from', 'to', 'kind'])
    expect(tool?.description).toContain('including ones under different parents')
    expect(ORCHESTRATOR_TOOLS.link_spaces).toEqual({ kind: 'pinned', acts: true })
  })

  test('links two spaces under different parents, signed as the agent’s, with its why, and logged for a parent', async () => {
    const { dir, door, logged, linksOf, db, project } = standing()
    const done = await call('link_spaces', { project: dir, from: 'auth/login', to: ['ci', 'release'], kind: 'blocks', why: 'the release needs sign-in' }, door())
    expect(done).toEqual({ text: `Linked in ${project.name}: CI › Release (ci/release) now waits for Auth › Login (auth/login). ${LINK_SPACES_SAYS.marked}`, failed: false })
    expect(linksOf()).toMatchObject([{ from: ['auth', 'login'], to: ['ci', 'release'], kind: 'blocks', by: { module: 'kehikot.claude', name: 'Claude' } }])
    const mark = new LinkMarks(db).all(project.uid!).find((one) => one.key === linkKey({ from: ['auth', 'login'], to: ['ci', 'release'], kind: 'blocks' }))
    expect(mark?.why).toBe('the release needs sign-in')
    expect(logged).toEqual([{ from: ['auth', 'login'], to: ['ci', 'release'], kind: 'blocks' }])
  })

  test('a space named by one id; shares between top-level spaces; the same link again changes nothing', async () => {
    const { dir, door, linksOf, project } = standing()
    const shared = await call('link_spaces', { project: dir, from: 'release', to: 'store', kind: 'shares' }, door())
    expect(shared.text).toBe(`Linked in ${project.name}: CI › Release (ci/release) and Auth › Session store (auth/store) now share. ${SHARES_MEANS} ${LINK_SPACES_SAYS.marked}`)
    expect(linksOf()).toHaveLength(1)
    expect(await call('link_spaces', { project: dir, from: 'ci', to: 'auth', kind: 'blocks' }, door())).toMatchObject({ failed: false })
    expect(await call('link_spaces', { project: dir, from: 'ci', to: 'auth', kind: 'blocks' }, door())).toEqual({ text: 'Already linked so; nothing changed.', failed: false })
  })

  test('refused in words: a loop, a space it holds, no such space, a bad kind, stacked on shares, a long why', async () => {
    const { dir, door, linksOf } = standing()
    await call('link_spaces', { project: dir, from: 'auth/login', to: 'ci/release', kind: 'blocks' }, door())
    const loop = await call('link_spaces', { project: dir, from: 'ci/release', to: 'auth/login', kind: 'blocks' }, door())
    expect(loop.failed).toBe(true)
    expect(loop.text).toContain('That would make a loop')
    expect((await call('link_spaces', { project: dir, from: ['auth'], to: ['auth', 'login'], kind: 'blocks' }, door())).text).toBe('A space cannot block a space it holds or is held by.')
    expect((await call('link_spaces', { project: dir, from: 'nope', to: 'ci', kind: 'blocks' }, door())).failed).toBe(true)
    expect((await call('link_spaces', { project: dir, from: 'auth', to: 'ci', kind: 'waits' }, door())).text).toBe(LINK_SPACES_SAYS.kind)
    expect((await call('link_spaces', { project: dir, from: 'auth', to: 'ci', kind: 'shares', stacked: true }, door())).text).toBe(LINK_SPACES_SAYS.stacked)
    expect((await call('link_spaces', { project: dir, from: 'auth', to: 'ci', kind: 'shares', why: 'x'.repeat(500) }, door())).text).toBe(LINK_SPACES_SAYS.why)
    expect(linksOf()).toHaveLength(1)
  })

  test('takes back its own link, never the person’s', async () => {
    const { dir, door, linksOf, project } = standing()
    editSpaceLinks(dir, { add: { from: ['auth'], to: ['ci'], kind: 'blocks', at: '2026-12-10T10:00:00.000Z' } })
    expect(await call('link_spaces', { project: dir, from: 'auth', to: 'ci', kind: 'blocks', remove: true }, door())).toEqual({ text: 'That link is the person’s; only they remove it.', failed: true })
    await call('link_spaces', { project: dir, from: 'auth/login', to: 'auth/store', kind: 'blocks' }, door())
    expect(await call('link_spaces', { project: dir, from: 'auth/login', to: 'auth/store', kind: 'blocks', remove: true }, door())).toEqual({
      text: `Took back in ${project.name}: Auth › Login (auth/login) blocks Auth › Session store (auth/store).`,
      failed: false,
    })
    expect(linksOf()).toHaveLength(1)
  })

  test('held while the parent that started this work is stopped: nothing is linked', async () => {
    const { dir, door, linksOf } = standing('The person stopped the space that started this work. Nothing was linked.')
    expect(await call('link_spaces', { project: dir, from: 'auth', to: 'ci', kind: 'blocks' }, door())).toEqual({ text: 'The person stopped the space that started this work. Nothing was linked.', failed: true })
    expect(linksOf()).toEqual([])
  })

  test('a conversation Kehikot did not place links too, as an agent’s, and no parent logs it', async () => {
    const { dir, door, linksOf, logged } = standing()
    expect((await call('link_spaces', { project: dir, from: 'auth', to: 'ci', kind: 'blocks' }, door(null))).failed).toBe(false)
    expect(linksOf()[0]?.by).toBeDefined()
    expect(logged).toEqual([])
  })
})
