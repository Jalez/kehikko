import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'
import { expect } from 'bun:test'
import { type Fixture, root } from './fixture.ts'
import { attachedChat } from '../harness/attachedChat.ts'
import { editSpaces } from '../../server/projects/spaces.ts'
import { createCanvas } from '../../server/projects/canvases.ts'
import type { Door } from '../../server/mcp/door.ts'
import { swapSpaceAt } from '../../server/mcp/tools/swapSpaceKehikko.ts'
import { editKehikko } from '../../server/mcp/tools/kehikot.ts'

const peer = { ...root, session: 'second' }
const other = { ...root, module: 'test.other' }
const ask = { space: ['review'], title: 'Review', brief: 'Check the restart sequence' }
const watch = { about: { space: ask.space }, when: 'done', why: 'Review finished' }

function layouts(w: Fixture) {
  const { db, runs, store } = w.host
  const { project } = w.here
  for (const name of ['Review', 'Fix']) editSpaces(project.path, { create: { parent: [], name } })
  const canvas = (name: string) => createCanvas(db, name, project.id)
  const home = canvas('Home'), first = canvas('First'), second = canvas('Second')
  const unused = canvas('Unused'), spare = canvas('Spare'), last = canvas('Last')
  const door = { db, here: w.here, orchestration: runs, parentLog: store, which: () => ({ ok: true, id: home.id }), wake: () => {} } as unknown as Door
  const swap = (many: boolean) => swapSpaceAt(project, { swap: { ...(many ? { paths: [['review'], ['fix']] } : { path: ['review'] }), kehikko: { use: many ? second.id : first.id } } }, door)!
  const remove = (many: boolean) => editKehikko.run({ door, canvas: unused, how: '', placed: () => undefined }, many ? { kehikot: [spare.id, last.id], remove: true } : { kehikko: unused.id, remove: true })
  return { door, swap, remove, canvas }
}

type Authority = Fixture & { layouts?: ReturnType<typeof layouts> }

async function checkReplacementAuthority(w: Authority) {
  const { runs, caller } = w.host
  const { project } = w.here
  const { door, swap, canvas } = w.layouts!
  expect(runs.choose(project, [], root, root).ok).toBe(false)
  expect(swap(false).failed).toBe(true)
  const stale = canvas('Stale')
  const removeStale = () => editKehikko.run({ door, canvas: stale, how: '', placed: () => undefined }, { kehikko: stale.id, remove: true })
  expect((await removeStale()).failed).toBe(true)
  expect((await runs.readOrchestration(w.here, caller)).text).toContain('Read-only status')
  expect(runs.watch(w.here, caller, watch).failed).toBe(true)
  // A parent-started chat later confirmed at Root may orchestrate, but keeps its layout restrictions.
  const delegated = { ...w.here, conversation: peer.session, token: 'p'.repeat(32) }
  door.here = delegated
  const tree = runs.who(delegated)
  expect(tree.role).toBe('tree')
  const delegatedRead = await runs.readOrchestration(delegated, tree)
  expect(delegatedRead.failed, delegatedRead.text).toBe(false)
  expect(swap(false).text).toContain('a parent started')
  expect((await removeStale()).text).toContain('a parent started')
  const child = { ...delegated, space: ['review'] }
  const place = runs.familyWords(child).join('\n')
  expect(place).toContain('Start 1 was requested by module test.agent, session coordinator.')
  expect(place).not.toContain(delegated.token)
  expect(place).not.toContain('Its conversation is')
  expect(runs.familyWords({ ...child, conversation: 'unrelated', token: 'unrelated' }).join('\n')).not.toContain('Start 1 was requested')
}

export const authoritySteps = defineSteps<Authority>(define => {
  define("Root has started Review", async w => {
    await w.start(ask)
  })
  define("another conversation and another module appear at Root", async w => {
    w.entries.push(attachedChat(peer), attachedChat(other))
  })
  define("peers can read run status and only the starter can watch Review", async w => {
    const { runs, caller } = w.host
    const read = await runs.readOrchestration(w.here, caller)
    expect(read.failed).toBe(false)
    expect(read.text).toContain('review')
    expect(read.text).not.toContain('fix')
    expect(runs.who(w.here).role).toBe('none')
    w.host.store.log(w.host.parent.id, 'start', 'Private orchestration activity', null)
    for (const here of [
      { ...w.here, conversation: peer.session, token: 'p'.repeat(32) },
      { ...w.here, module: other.module, token: 'o'.repeat(32) },
    ]) {
      const status = await runs.readOrchestration(here, caller)
      expect(status.failed).toBe(false)
      expect(status.text).toContain('start 1: review, started, requested by module test.agent, session coordinator')
      expect(status.text).not.toContain(ask.title)
      expect(status.text).not.toContain(ask.brief)
      expect(status.text).not.toContain('Private orchestration activity')
      expect(runs.watch(here, caller, watch).failed).toBe(true)
      expect((await runs.startInSpace(here, caller, { ...ask, space: ['fix'] })).failed).toBe(true)
    }
    for (const here of [{ ...w.here, token: 'wrong' }, { ...w.here, conversation: 'unattached' }, { ...w.here, space: ['missing'] }]) {
      expect((await runs.readOrchestration(here, caller)).failed).toBe(true)
    }
    expect(runs.watch(w.here, caller, { ...watch, about: { space: ['fix'] } }).failed).toBe(true)
    expect(runs.watch(w.here, caller, watch).failed).toBe(false)
    expect((await runs.startInSpace(w.here, caller, ask)).failed).toBe(true)
  })
  define("stopping the parent ends the starter's access", async w => {
    const { runs, caller } = w.host
    w.host.store.stop(w.host.parent.id)
    expect((await runs.readOrchestration(w.here, caller)).failed).toBe(true)
  })
  define("I reconfirm the original Root conversation", async w => {
    w.layouts = layouts(w)
    const { runs, caller } = w.host
    const { project } = w.here
    expect(runs.choose(project, [], root, root).ok).toBe(true)
    expect((await runs.readOrchestration(w.here, caller)).failed).toBe(false)
  })
  define("only that conversation can swap and remove layouts singly and in batches", async w => {
    const { door, swap, remove } = w.layouts!
    for (const here of [{ ...w.here, conversation: peer.session }, { ...w.here, module: other.module }]) {
      door.here = here
      expect(swap(false).failed).toBe(true)
      expect((await remove(false)).failed).toBe(true)
    }
    door.here = w.here
    for (const many of [false, true]) {
      expect(swap(many).text).toContain('Done')
      expect((await remove(many)).failed).toBe(false)
    }
  })
  define("I replace Root with a conversation the parent started", async w => {
    const { runs } = w.host
    const { project } = w.here
    w.session = peer.session
    await w.start(ask)
    expect(runs.choose(project, [], peer, root).ok).toBe(true)
  })
  define("the former Root has status only and the replacement can orchestrate with layout restrictions", checkReplacementAuthority)
})
