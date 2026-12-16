import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spacesMovedBy } from '../server/agents/orchestrator/spacesMoved.ts'

/**
 * `CONTENT_SPACES_EVERYWHERE` is what a reader of every project's runs (`spaces.runs { everywhere: true }`) follows. It
 * moves when a project's runs moved, not on every move of its spaces: an Inbox turn or a tree edit fires many times a
 * minute while agents work and moves no run, and each was a read of every such reader, answered as before.
 */
function world() {
  const runs = new Map<string, unknown>([['/a', { runs: [], waiting: [] }], ['/b', { runs: [], waiting: [] }]])
  const told = { spaces: [] as string[], everywhere: [] as string[] }
  const moved = spacesMovedBy({
    spaces: (root) => told.spaces.push(root),
    everywhere: (root) => told.everywhere.push(root),
    projects: () => ['/a', '/b'],
    runs: (root) => runs.get(root) ?? null,
  })
  return { runs, told, moved }
}

describe('every project’s news of runs moves only when runs moved', () => {
  test('spaces moves that change no run tell CONTENT_SPACES each time and CONTENT_SPACES_EVERYWHERE never after the first', () => {
    const { told, moved } = world()
    moved('/a')
    const first = told.everywhere.length
    for (let i = 0; i < 10; i++) moved('/a')
    expect(told.spaces).toHaveLength(11)
    expect(told.everywhere.length - first).toBe(0)
  })

  test('a change of one project’s runs moves the news in every project, once', () => {
    const { runs, told, moved } = world()
    moved('/a')
    moved('/b')
    told.everywhere.length = 0
    runs.set('/b', { runs: [{ id: '12' }], waiting: [] })
    moved('/b')
    moved('/b')
    expect(told.everywhere).toEqual(['/a', '/b'])
  })

  test('the first move of a project is told: nothing is known of its runs yet', () => {
    const { told, moved } = world()
    moved('/a')
    expect(told.everywhere).toEqual(['/a', '/b'])
  })

  test('the host wires it so', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
    expect(source).toContain('const spacesMoved = spacesMovedBy({')
    expect(source).toContain('runs: (root) => spaceRuns.read(root)')
  })
})
