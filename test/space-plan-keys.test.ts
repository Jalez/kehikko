import { describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'

import { SpacePlanKeys } from '../server/projects/spacePlanKeys.ts'

/** A step is a child space: each space keeps its plan key, and the retired step_spaces rows are copied, never deleted. */
describe('space plan keys', () => {
  const step = { module: 'kehikot.plans', epic: 'auth', id: 'wire' }

  test('one key per space, at any depth, found both ways', () => {
    const db = new Database(':memory:')
    const keys = new SpacePlanKeys(db, () => 1)
    for (const space of [['auth', 'wire'], ['auth', 'sign-in', 'form', 'fields', 'wire']]) {
      keys.set('p', step, space)
      expect(keys.get('p', step)).toEqual(space)
      expect(keys.stepOf('p', space)).toEqual(step)
    }
    /* The step's earlier space is not its any more. */
    expect(keys.stepOf('p', ['auth', 'wire'])).toBeNull()
  })

  test('the retired step_spaces rows become plan keys lazily, and stay where they were', () => {
    const db = new Database(':memory:')
    db.exec(`create table step_spaces (project text not null, module text not null, epic text not null, step text not null, space text not null, at integer not null, primary key (project, module, epic, step));
      insert into step_spaces values ('p', 'kehikot.plans', 'auth', 'wire', 'auth/wire', 5);`)
    const keys = new SpacePlanKeys(db)
    expect(keys.stepOf('p', ['auth', 'wire'])).toEqual(step)
    expect(keys.get('p', step)).toEqual(['auth', 'wire'])
    expect(db.query<{ n: number }, []>('select count(*) as n from step_spaces').get()!.n).toBe(1)
  })
})
