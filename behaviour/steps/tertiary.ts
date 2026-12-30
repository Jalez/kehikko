import { contextSchema } from 'kehikot-module-protocol'
import { toWireContext, whileFrozen } from '../../src/host/context.ts'
import { expect } from 'bun:test'
import { agentsOnIn, rolesOn, whileOut } from '../../server/agents/kehikkoAgents.ts'
import { Delegating } from '../../server/agents/orchestrator/delegating.ts'
import { ParentStore } from '../../server/agents/orchestrator/store.ts'
import { editKehikkoSettings, readKehikkoSettings, type KehikkoSettingsEdit } from '../../server/projects/kehikkoSettings.ts'
import { migrateSpaceAgents } from '../../server/projects/spaceAgents.ts'
import { agentRoleFor, wireAgentRole, missingSpaceAgents } from '../../src/shared/kehikkoSettings.ts'
import { ALPHA, BETA, type TwoKehikot } from '../harness/primary.ts'
import type { Define } from './places.ts'

const third = 'kehikot.gamma'
const ids = [ALPHA, BETA, third]
const space = ['auth', 'login']

export function tertiarySteps(define: Define<TwoKehikot>) {
  define('I assign three distinct agents to Auth › Login', w => {
    const key = w.key('Build')
    w.spaces.remember(w.project, '', key)
    migrateSpaceAgents(w.db, w.spaces)
    const edit = (change: KehikkoSettingsEdit) =>
      editKehikkoSettings(w.db, w.project, key, change, ids, Date.now, space.join('/')).ok
    expect(edit({ primary: ALPHA })).toBe(true)
    expect(edit({ tertiary: third })).toBe(false)
    expect(edit({ secondary: BETA })).toBe(true)
    for (const tertiary of [ALPHA, BETA, 'unknown']) expect(edit({ tertiary })).toBe(false)
    expect(edit({ tertiary: third })).toBe(true)
    expect(edit({ secondary: null })).toBe(true)
    expect(readKehikkoSettings(w.db, w.project, key, space.join('/')).tertiary).toBeNull()
    expect(edit({ secondary: BETA })).toBe(true)
    expect(edit({ tertiary: third })).toBe(true)
  })
  define('work and delegation follow their order across layouts without changing Root', w => {
    migrateSpaceAgents(w.db, w.spaces)
    const key = w.key('Review')
    const settings = readKehikkoSettings(w.db, w.project, key, space.join('/'))
    expect(settings).toMatchObject({ primary: ALPHA, secondary: BETA, tertiary: third })
    expect(readKehikkoSettings(w.db, w.project, key, '').tertiary).toBeNull()
    expect(missingSpaceAgents(settings, [])).toEqual(ids)
    expect(missingSpaceAgents(settings, [third])).toEqual([])
    const agents = ids.map(id => ({ id, name: id, icon: null }))
    const answer = { agents, settings, primary: ALPHA, due: false, agent: null }
    expect(agentRoleFor(third, answer)).toBe('tertiary')
    const context = toWireContext({ project: null, epic: null }, 'dark')
    const supported = contextSchema.parse({ ...context, agentRole: 'tertiary' }).agentRole ?? null
    expect(ids.map(id => wireAgentRole(id, answer))).toEqual(['primary', 'secondary', supported])
    const held = { ...context, agentRole: wireAgentRole(BETA, answer) }
    const next = { ...context, agentRole: wireAgentRole(third, answer) }
    expect(whileFrozen(held, next)?.agentRole).toBe(supported)
    const on = agentsOnIn(w.db, () => ids, id => id)(w.project, key, space)
    const limited = new Set<string>()
    const out = (id: string) => limited.has(id) ? 1 : null
    const delegation = new Delegating({
      agents: () => ({ ...rolesOn(on), agents: ids, kehikko: null }),
      store: new ParentStore(w.db), attached: () => [], nameOf: id => id, out,
    })
    for (const [count, expected] of [[0, ALPHA], [1, BETA], [2, third], [1, BETA], [0, ALPHA]] as const) {
      limited.clear()
      for (const id of ids.slice(0, count)) limited.add(id)
      expect(whileOut(on, out).primary).toBe(expected)
      expect(delegation.role(w.project, space)?.standIn).toBe(count ? expected : null)
    }
    for (const id of ids) limited.add(id)
    expect(delegation.nobody(w.project, space)).toContain('Nothing was started')
  })
}
