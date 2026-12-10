import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { CHANGED_SINCE_HEAD, placeDoorsSchema, sessionNotes, type NotesTold } from 'kehikot-module-protocol'

import { changesOfCopy, hostChanges, hostChangesWhenRead } from '../server/agents/agentChanges.ts'
import { createCanvas, editCanvas, open, type Canvas } from '../server/projects/canvases.ts'
import { createEpic } from '../server/projects/holdings.ts'
import { modulesOn, placeDesk, type ModuleAbout } from '../server/agents/placeRoutes.ts'
import { addProject } from '../server/projects/projects.ts'

/**
 * What changed for agent sessions (protocol 2.61.0): each module's version and its releases' "For
 * agents" lines, read from the copy it runs, and Kehikot's own from FOR_AGENTS.md and for-agents/, handed beside the
 * modules on a session's kehikko so its next prompt after an update is told them, once.
 */

const ROOT = join(import.meta.dir, '..')

let copy: string
beforeEach(() => {
  copy = realpathSync(mkdtempSync(join(tmpdir(), 'agent-changes-')))
})
afterEach(() => rmSync(copy, { recursive: true, force: true }))

const release = (version: string, notes: Record<string, string>) => {
  writeFileSync(join(copy, 'package.json'), JSON.stringify({ name: 'm', version }))
  mkdirSync(join(copy, 'notes'), { recursive: true })
  for (const [file, text] of Object.entries(notes)) writeFileSync(join(copy, 'notes', file), text)
}

describe('a copy', () => {
  test('its version, and its releases up to it that say something to agents, newest first', () => {
    release('1.3.0', {
      '1.1.0.md': '- People.\n\n## For agents\n- one-one',
      '1.2.0.md': '- People only.',
      '1.3.0.md': '- People.\n\nFor agents: `queue_wait` waits.',
      'README.md': '## For agents\n- not a release',
    })
    expect(changesOfCopy(copy)).toEqual({ version: '1.3.0', changes: [{ version: '1.3.0', lines: ['`queue_wait` waits.'] }, { version: '1.1.0', lines: ['one-one'] }] })
  })

  test('read again when it is updated, not before', () => {
    release('1.0.0', { '1.0.0.md': '## For agents\n- first' })
    const first = changesOfCopy(copy)
    expect(changesOfCopy(copy)).toBe(first)
    release('1.1.0', { '1.1.0.md': '## For agents\n- second' })
    const later = new Date(Date.now() + 5000)
    utimesSync(join(copy, 'package.json'), later, later)
    expect(changesOfCopy(copy).version).toBe('1.1.0')
    expect(changesOfCopy(copy).changes.map((one) => one.version)).toEqual(['1.1.0', '1.0.0'])
  })

  test('a folder without a version, or none at all, says nothing', () => {
    expect(changesOfCopy(copy)).toEqual({ version: null, changes: [] })
    expect(changesOfCopy(null)).toEqual({ version: null, changes: [] })
    writeFileSync(join(copy, 'package.json'), '{"version":"next"}')
    expect(changesOfCopy(copy).version).toBeNull()
    writeFileSync(join(copy, 'package.json'), '{"version":"2.0.0"}')
    utimesSync(join(copy, 'package.json'), new Date(Date.now() + 9000), new Date(Date.now() + 9000))
    expect(changesOfCopy(copy)).toEqual({ version: '2.0.0', changes: [] })
  })
})

describe('Kehikot’s own', () => {
  test('numbered sections, newest number as the version', () => {
    expect(hostChanges('# For agents\n\nIntro.\n\n## 3\n- three\n\n## 2\n\n## 1\n- one\n- one more')).toEqual({
      version: '3.0.0',
      changes: [
        { version: '3.0.0', lines: ['three'] },
        { version: '1.0.0', lines: ['one', 'one more'] },
      ],
    })
    expect(hostChanges('# For agents\n\nNothing yet.')).toBeNull()
  })

  /* A development host's start does not wait for git to assemble them (`hostNotes`): none until they are read. */
  test('read without holding the start: none until the text is in', async () => {
    let give: (text: string) => void = () => {}
    const now = hostChangesWhenRead(() => new Promise<string>((done) => (give = done)))
    expect(now()).toBeNull()
    give('# For agents\n\n## 2\n- two\n')
    await Bun.sleep(0)
    expect(now()).toEqual({ version: '2.0.0', changes: [{ version: '2.0.0', lines: ['two'] }] })
  })

  test('FOR_AGENTS.md parses, and every number in it is said to agents', () => {
    const text = readFileSync(join(ROOT, 'FOR_AGENTS.md'), 'utf8')
    const read = hostChanges(text)
    expect(read).not.toBeNull()
    const numbers = [...text.matchAll(/^## (\d+)\s*$/gm)].map((match) => `${match[1]}.0.0`)
    expect(read!.changes.map((one) => one.version)).toEqual(numbers)
  })
})

describe('a session’s place answer', () => {
  /* What an update changed for agents is said once as the host's message (`agentNews.ts`, #578), so the place
     answer carries no lines for it: a session is not told the same again at its next prompt. */
  let db: Database
  let folder: string
  let writing: Canvas
  beforeEach(() => {
    db = open(':memory:')
    folder = realpathSync(mkdtempSync(join(tmpdir(), 'agent-changes-place-')))
    const added = addProject(db, folder, 'thesis')
    if (!added.ok) throw new Error(added.why)
    createEpic(folder, { title: 'Methods', slug: 'methods' })
    writing = createCanvas(db, 'writing', added.project.id)
    editCanvas(db, writing.id, { placements: [{ i: 'kehikot.queue', x: 0, y: 0, w: 6, h: 10 }] })
  })
  afterEach(() => {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  })

  test('carries no version and no lines for agents, so a prompt after an update says nothing of it', async () => {
    const about: ModuleAbout[] = [{ id: 'kehikot.queue', name: 'Test runs', summary: 'Runs tests.', skills: [] }]
    const desk = placeDesk({
      db,
      hostUrl: () => 'http://127.0.0.1:4180/mcp',
      doors: async () => [],
      modules: async () => about,
      known: () => new Map(),
      open: () => null,
      changed: () => {},
      originOf: async () => null,
      fetch: (async () => new Response('{}')) as unknown as typeof fetch,
    })
    const reply = await desk.route(
      new Request('http://127.0.0.1:4180/host/place', { method: 'POST', body: JSON.stringify({ module: 'kehikot.claude', token: 'a'.repeat(32), project: folder, kehikko: writing.key }) }),
      new URL('http://127.0.0.1:4180/host/place'),
    )
    const answer = placeDoorsSchema.parse(await reply!.json())
    expect(answer.host).toBeUndefined()
    expect(answer.modules?.[0]).not.toHaveProperty('version')
    expect(answer.modules?.[0]).not.toHaveProperty('changes')
    const input = {
      place: { project: folder, epic: 'methods', parts: [], kehikko: { key: writing.key } },
      modules: answer.modules ?? null,
      host: answer.host ?? null,
      self: { module: 'kehikot.claude', name: 'Agent', door: 'agent' },
    }
    const start = sessionNotes(input, 'start', null)
    const told: NotesTold = { ...start.told, versions: { 'kehikot.queue': '1.0.0' }, host: '1.0.0' }
    expect(sessionNotes(input, 'prompt', told).text ?? '').not.toContain(CHANGED_SINCE_HEAD)
    expect(modulesOn(writing, about, [])[0]).not.toHaveProperty('version')
  })
})
