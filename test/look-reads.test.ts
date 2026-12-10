import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { StartRow } from '../server/agents/agentStarts.ts'
import { readOnce } from '../server/agents/orchestrator/lookReads.ts'
import { runsOf } from '../server/agents/orchestrator/wiring.ts'
import type { Project } from '../server/projects/projects.ts'

/*
 * #548: an Inbox report woke the sub-spaces watch, and its look asked an agent module about the same conversation
 * once per parent whose tree holds it — 14 `facts` asks of four conversations for one report. A look reads each
 * conversation once, and a report that moved only an agent's words wakes no look at all.
 */

const project = { id: 1, path: '/p', name: 'p', uid: 'u' } as unknown as Project
const row = (id: number, token: string, step: StartRow['step'] = null): StartRow =>
  ({ id, project: 1, module: 'm', asker: null, agent: { module: 'kehikot.agent', name: 'Agent' }, title: `t${id}`, place: null, folder: '/p', handle: null, conversation: `c${id}`, token, outcome: 'started', why: '', at: id, step }) as unknown as StartRow

describe('one look asks about each conversation once', () => {
  test('every parent of one look shares its reads: the same rows are asked once, a new look asks again', async () => {
    const asked: string[] = []
    const statuses: string[] = []
    const w = {
      facts: async (one: { token: string }) => {
        asked.push(one.token)
        return { working: true }
      },
      status: async (_root: string, epic: string) => {
        statuses.push(epic)
        return null
      },
    }
    const parent = [row(1, 'tok-a'), row(2, 'tok-b'), row(3, 'tok-c', { module: 'kehikot.journeys', epic: 'auth', id: 's1' })]
    const subParent = [row(1, 'tok-a'), row(2, 'tok-b'), row(4, 'tok-d', { module: 'kehikot.journeys', epic: 'auth', id: 's2' })]
    const look = new Map<string, Promise<unknown>>()
    const first = await runsOf(w, project, parent, look)
    await runsOf(w, project, subParent, look)
    await runsOf(w, project, parent, look)
    expect(asked.sort()).toEqual(['tok-a', 'tok-b'])
    expect(statuses).toEqual(['auth'])
    expect(first.get(1)?.state).toBeDefined()
    await runsOf(w, project, parent, new Map())
    expect(asked).toHaveLength(4)
  })

  test('two asks at once share one read', async () => {
    let reads = 0
    const look = new Map<string, Promise<unknown>>()
    const read = () => readOnce(look, 'k', async () => ++reads)
    expect(await Promise.all([read(), read(), read()])).toEqual([1, 1, 1])
    expect(reads).toBe(1)
    expect(await readOnce(undefined, 'k', async () => ++reads)).toBe(2)
  })

  test('the watch hands every parent of a look the same reads', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'server', 'agents', 'orchestrator', 'watch.ts'), 'utf8')
    expect(source).toContain('out.push(await this.#lookParent(project, row, tree, reads))')
    expect(source).toContain('await this.deps.runs(project, rows, reads)')
  })
})

describe('an Inbox report that moved only words wakes no look', () => {
  const source = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
  test('the watch hears the Inbox by its turns, never by its every revision', () => {
    expect(source).toContain("inbox.onTurned = (project) => {\n  wakes.readsChanged(project, 'parents')\n  watching?.watcher.soon(project, 'inbox')")
    expect(source).toContain('const project = said.map ?? said.epics ?? said.messages ??')
    expect(source).not.toContain('said.inbox ??')
  })
})
