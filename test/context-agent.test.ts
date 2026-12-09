import { describe, expect, test } from 'bun:test'
import { contextSchema } from 'kehikot-module-protocol'

import { toWireContext, type Subject } from '../src/host/context.ts'
import { receiverContext, type ContextFacts } from '../src/host/connectionContext.ts'
import { agentOnWire, kehikkoSettingsAnswerSchema, shownPrimary } from '../src/shared/kehikkoSettings.ts'
import { AUTOMATIC, switched } from '../src/shared/connections.ts'
import { NOTHING_SAID } from '../src/host/said.ts'

/**
 * `context.agent` (protocol 2.148.0): every module on a kehikko is told its primary agent, by name, and
 * how its program spells a skill when its manifest says. Read off the manifest, never the id; one rule
 * at Root and at every depth of the tree.
 */

const ONE = { id: 'kehikot.one', name: 'One' }
const TWO = { id: 'kehikot.two', name: 'Two' }
const manifests: Record<string, unknown> = {
  [ONE.id]: { declares: { agentSessions: { loadsSkills: true, skillPrefix: '$' } } },
  [TWO.id]: { declares: { agentSessions: { loadsSkills: true } } },
}
const manifestOf = (id: string) => manifests[id] as never

describe('agentOnWire', () => {
  test('the only agent module, with its spelling', () => {
    const primary = shownPrimary([ONE.id], { primary: null, later: [] })
    expect(agentOnWire(primary, [ONE], manifestOf)).toEqual({ name: 'One', skillPrefix: '$' })
  })

  test('the chosen one of several; a manifest that does not say gives the name alone', () => {
    const primary = shownPrimary([ONE.id, TWO.id], { primary: TWO.id, later: [] })
    expect(agentOnWire(primary, [ONE, TWO], manifestOf)).toEqual({ name: 'Two' })
  })

  test('several and none chosen, or none at all: null', () => {
    expect(agentOnWire(shownPrimary([ONE.id, TWO.id], { primary: null, later: [] }), [ONE, TWO], manifestOf)).toBeNull()
    expect(agentOnWire(shownPrimary([], { primary: null, later: [] }), [], manifestOf)).toBeNull()
  })

  test('a spelling the protocol does not know is none; a module not answering is named without one', () => {
    expect(agentOnWire(ONE.id, [ONE], () => ({ declares: { agentSessions: { skillPrefix: '#' } } }) as never)).toEqual({ name: 'One' })
    expect(agentOnWire(ONE.id, [ONE], () => null)).toEqual({ name: 'One' })
    expect(agentOnWire(ONE.id, [], manifestOf)).toBeNull()
  })

  test('the settings answer carries it, and reads an older server’s as null', () => {
    const base = { settings: { primary: null, later: [] }, agents: [], primary: null, due: false }
    expect(kehikkoSettingsAnswerSchema.parse(base).agent).toBeNull()
    expect(kehikkoSettingsAnswerSchema.parse({ ...base, agent: { name: 'One', skillPrefix: '$' } }).agent).toEqual({ name: 'One', skillPrefix: '$' })
  })
})

const project = { id: 1, name: 'p', path: '/p', uid: null } as never
const space = (...ids: string[]) => ({ id: ids[ids.length - 1]!, path: ids.map((id) => ({ id, name: id })), picked: [] })
const AGENT = { name: 'One', skillPrefix: '$' as const }

describe('the context says it, at every depth', () => {
  const cases: [string, Subject][] = [
    ['Root (no space)', { epic: null, project }],
    ['a top-level space', { epic: 'auth', project, space: space('auth') }],
    ['three deep', { epic: 'auth', project, space: space('auth', 'login', 'form') }],
    ['All spaces', { epic: null, project, scope: 'project' }],
  ]
  for (const [where, subject] of cases) {
    test(where, () => {
      const told = toWireContext(subject, 'light', { agent: AGENT })
      expect(told.agent).toEqual(AGENT)
      expect(contextSchema.parse(told).agent).toEqual(AGENT)
      expect(toWireContext(subject, 'light', { agent: null }).agent).toBeNull()
      expect('agent' in toWireContext(subject, 'light')).toBe(false)
    })
  }

  test('it survives an epic slug the protocol refuses, like the kehikko does', () => {
    const told = toWireContext({ epic: 'NOT A SLUG', project }, 'light', { agent: AGENT, kehikko: { id: 1, name: 'one', key: 'one' } })
    expect(told.epic).toBeNull()
    expect(told.agent).toEqual(AGENT)
  })

  test('a module with a connection switched off is still told it: it is the kehikko’s, not a module’s word', () => {
    const facts: ContextFacts = {
      subject: { epic: 'e', project },
      theme: 'light',
      selection: ['gh#1'],
      selectedBy: 'kehikot.picker',
      kehikko: { id: 1, name: 'one', key: 'one' },
      said: NOTHING_SAID,
      placed: ['kehikot.picker', 'kehikot.reader'],
      hostPoints: 'host',
      placements: [],
      dispositions: [],
      tracker: { at: null, refreshing: false },
      content: [],
      parts: [],
      location: null,
      address: null,
      agent: AGENT,
    }
    const off = switched(AUTOMATIC, { kind: 'selection', from: 'kehikot.picker', to: 'kehikot.reader', about: '' }, false)
    const own = receiverContext(facts, 'kehikot.reader', off)
    expect(own?.selection).toEqual([])
    expect(own?.agent).toEqual(AGENT)
  })
})
