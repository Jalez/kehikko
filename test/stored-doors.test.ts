import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { storedDoors } from '../server/agents/storedDoors.ts'
import { ensureKnown, rememberDoor } from '../server/projects/known.ts'

/*
 * #691: the doors `POST /host/place` hands a session come from what the host keeps, never from a sweep it waits for.
 * An agent module waits 1.5 s for that answer when it starts or resumes a conversation; a restarted host's first sweep
 * takes longer whenever a module is still starting, and the conversation was resumed with no doors of its own.
 */

const stable = (id: string, url: string) => `http://127.0.0.1:4170/m/${id}${new URL(url).pathname}`

describe('the doors a session is handed', () => {
  test('each registered module’s kept door, at its registration’s address now, on its stable address', () => {
    const db = new Database(':memory:')
    ensureKnown(db)
    rememberDoor(db, 'kehikot.map', { path: '/mcp', transport: 'http', as: 'map' })
    rememberDoor(db, 'kehikot.old', { path: '/sse', transport: 'sse', as: null })
    const doors = storedDoors(
      db,
      [
        { id: 'kehikot.map', url: 'http://127.0.0.1:20001' },
        { id: 'kehikot.old', url: 'http://127.0.0.1:20002' },
        /* Registered, never seen running: no door is kept for it, so none is handed. */
        { id: 'kehikot.new', url: 'http://127.0.0.1:20003' },
      ],
      stable,
    )
    expect(doors).toEqual([
      { module: 'kehikot.map', declared: 'map', url: 'http://127.0.0.1:4170/m/kehikot.map/mcp', transport: 'http' },
      { module: 'kehikot.old', declared: null, url: 'http://127.0.0.1:4170/m/kehikot.old/sse', transport: 'sse' },
    ])
  })

  test('the server hands them without a sweep, and says modules and everywhere only from a sweep that ended', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
    const desk = source.slice(source.indexOf('const placeRoutes = placeDesk({'), source.indexOf('known: () => agentKnowsRead(),'))
    expect(desk).toContain('doors: async () => storedDoors(db, (await readRegistrations()).registrations, agentDoorUrl),')
    expect(desk).not.toContain('sweep()')
    expect(desk).toContain('const seen = sweeper.seen')
    /* And the person's agent config is read without holding the event loop. */
    expect(source).toContain('known: () => agentKnowsRead(),')
  })
})
