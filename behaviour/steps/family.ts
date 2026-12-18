/**
 * `features/family.feature`: a space knows its parent and its sub-spaces. The parent space is the orchestrator: a
 * space's conversation knows its parent and its sub-spaces, at every depth. Root has no parent and works with the
 * person directly.
 */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { AT_EVERY_DEPTH, type Kehikot } from '../harness/world.ts'
import { atEach } from './places.ts'

const FAMILY = {
  0: { parent: 'none: it works with the person directly', parentSaid: 'it has no parent and works with the person directly', children: 'Auth and Billing', childrenSaid: ['Auth (auth', 'Billing (billing'] },
  1: { parent: 'Root', parentSaid: 'Its parent space: Root, the root space.', children: 'Login', childrenSaid: ['Its sub-spaces: Login (auth/login'] },
  3: { parent: 'Auth › Login', parentSaid: 'Its parent space: Auth › Login (auth/login).', children: 'none', childrenSaid: ['It has no sub-spaces.'] },
} as const
const FAMILIES = AT_EVERY_DEPTH.map((place) => ({ ...place, ...FAMILY[place.depth] }))

export const familySteps = defineSteps<Kehikot>((define) => {
  atEach(define, 'a conversation is for <space> and asks where it is', AT_EVERY_DEPTH, async (w, { path }) => {
    await w.agent.must('set_my_place', path.length ? { project: w.host.project, space: path } : { project: w.host.project, epic: null })
    w.kept.set('place', await w.agent.must('my_place'))
  })

  atEach(define, 'it is told it belongs to <space>, in the same words at every depth', AT_EVERY_DEPTH, (w, { path, space }) => {
    const first = String(w.kept.get('place')).split('\n')[0]!
    const said = path.length ? `space ${space} (${path.join('/')})` : 'Root (the whole project)'
    expect(first).toContain(`, ${said}`)
    expect(first).not.toContain('sub-spaces')
    expect(first).not.toContain('no space')
  })

  atEach(define, 'it is told its parent is <parent>', FAMILIES, (w, { parentSaid }) => {
    expect(w.kept.get('place')).toContain(parentSaid)
  })

  atEach(define, 'it is told its sub-spaces are <children>', FAMILIES, (w, { childrenSaid }) => {
    for (const said of childrenSaid) expect(w.kept.get('place')).toContain(said)
  })
})
