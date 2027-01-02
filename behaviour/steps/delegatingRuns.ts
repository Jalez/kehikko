import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { Kehikot } from '../harness/world.ts'
import { ALPHA, AUTH, LOGIN, agentOf, listOf, tell, type Item } from './delegatingFixture.ts'

const terminal = ':c4bad930-330d-45d7-88bf-8110932acdce'
const release = ':legacy-1234'
const request = (label: string, suffix = terminal): Item => ({
  id: 'alpha-run-1:decision' + suffix, session: 'alpha-run-1', place: LOGIN, since: 1234,
  label, event: 'needs-decision', state: 'attention',
  question: { text: label, to: { module: ALPHA, session: 'alpha-run-1' } },
})
const revision = async (w: Kehikot, suffix = terminal) => {
  const read = await agentOf(w, 'alpha-1').must('read_orchestration')
  const line = read.split('\n').find(row => row.includes(request('', suffix).id + '"'))
  return /retire ([a-f0-9]{64})/.exec(line ?? '')![1]!
}
const obsolete = (w: Kehikot, retire: string) => ({ start: w.kept.get('start'), retire, why: 'Work reassigned' })

export const runSteps = defineSteps<Kehikot>((define) => {
  define('Alpha started “Fix sign-in” in Login', async (w) => {
    const said = await agentOf(w, 'alpha-1').must('start_in_space', { space: ['auth', 'login'], title: 'Fix sign-in', brief: 'Sign-in fails twice.' })
    w.kept.set('start', Number(/start (\d+)/.exec(said)![1]))
  })
  define('Login waits with a turn question and a program permission prompt too', async w => {
    const list = listOf(w, ALPHA)
    list.set('turn', request('Which build?', ''))
    list.set('prompt', { ...request('Waiting for your permission to use Bash: build'), id: 'alpha-run-1', event: undefined })
    list.set('other', request('Unrecognized?', ':other'))
    await tell(w, ALPHA)
  })
  define('the parent retires the legacy release question and the turn question separately', async w => {
    const parent = agentOf(w, 'alpha-1')
    const read = await parent.must('read_orchestration')
    expect(read).toContain('blocked on a permission prompt')
    expect(read.match(/retire [a-f0-9]{64}/g)).toHaveLength(3)
    const turn = await revision(w, '')
    await parent.must('close_run', obsolete(w, await revision(w, release)))
    expect((await w.person.inbox().item('Which build?')).dismissed).toBeNull()
    await parent.must('close_run', obsolete(w, turn))
  })
  define('the terminal question and program permission still wait', async w => {
    const box = w.person.inbox()
    for (const label of ['Release?', 'Which build?']) {
      const item = await box.item(label)
      expect(item.dismissed).toBe(item.entered!)
      expect(item.answered).toBeUndefined()
    }
    for (const label of ['Terminal?', 'Waiting for your permission to use Bash: build', 'Unrecognized?'])
      expect((await box.item(label)).dismissed).toBeNull()
    expect(await revision(w)).toBe(String(w.kept.get('revision')))
  })
})

async function checkStaleRevision(w: Kehikot) {
  const parent = agentOf(w, 'alpha-1')
  const stale = obsolete(w, String(w.kept.get('revision')))
  expect((await parent.call('close_run', stale)).failed).toBe(true)
  expect((await w.person.inbox().item('Which branch?')).dismissed).toBeNull()
  const current = obsolete(w, await revision(w))
  for (const place of [
    { epic: 'billing', parts: ['invoices'], space: ['billing', 'invoices'] },
    { epic: 'auth', parts: ['missing'], space: ['auth', 'missing'] },
    AUTH,
  ]) {
    listOf(w, ALPHA).set('decision', { ...request('Which branch?'), place })
    await tell(w, ALPHA)
    expect(await parent.must('read_orchestration')).not.toContain('Decision "' + ALPHA + '/' + request('').id)
    expect((await parent.call('close_run', current)).failed).toBe(true)
    expect((await w.person.inbox().item('Which branch?')).dismissed).toBeNull()
  }
  const prompt = 'Waiting for your permission to use Bash: build'
  listOf(w, ALPHA).set('decision', request(prompt))
  await tell(w, ALPHA)
  expect(await parent.must('read_orchestration')).not.toContain('Decision "' + ALPHA + '/' + request(prompt).id)
  expect((await parent.call('close_run', current)).failed).toBe(true)
  expect((await w.person.inbox().item(prompt)).dismissed).toBeNull()
}

export const obsoleteSteps = defineSteps<Kehikot>((define) => {
  define('Login asks for a terminal and separately asks about release timing', async w => {
    listOf(w, ALPHA).set('decision', request('Terminal?'))
    listOf(w, ALPHA).set('timing', request('Release?', release))
    await tell(w, ALPHA)
    w.kept.set('revision', await revision(w))
  })
  define('the child has no host connection', async w => {
    const project = (await w.person.project()).id
    expect((await w.person.post('/host/inbox/report', { project, module: ALPHA, name: 'Alpha', silent: true })).ok).toBe(true)
  })
  define('the parent retires the obsolete child request after reassigning the work', async w => {
    const args = obsolete(w, String(w.kept.get('revision')))
    const parent = agentOf(w, 'alpha-1')
    const beta = agentOf(w, 'beta-1')
    expect((await beta.call('read_orchestration')).text).not.toContain(args.retire)
    const refused = await beta.call('close_run', args)
    expect(refused.failed).toBe(true)
    expect(refused.text).not.toContain('Terminal?')
    expect((await parent.call('close_run', { ...args, project: 99999 })).failed).toBe(true)
    expect((await parent.call('close_run', { ...args, start: 99999 })).failed).toBe(true)
    expect((await parent.call('close_run', { ...args, why: ' ' })).failed).toBe(true)
    expect(await parent.must('close_run', args)).toContain('Retired one request')
    expect((await parent.call('close_run', args)).failed).toBe(true)
    await tell(w, ALPHA)
  })
  define('only the terminal request is put away without an answer and I can undo it', async w => {
    const box = w.person.inbox()
    const item = await box.item('Terminal?')
    expect(item.dismissed).toBe(item.entered!)
    expect(item.answered).toBeUndefined()
    expect((await box.item('Release?')).dismissed).toBeNull()
    const { module, id } = (await box.items()).find(one => one.label.includes('retired a request'))!
    const project = (await w.person.project()).id
    expect((await w.person.post('/host/inbox/clearing/undo', { module, id, project, pressed: true })).ok).toBe(true)
    expect((await box.item('Terminal?')).dismissed).toBeNull()
  })
  define('a new question in the retired slot appears again', async w => {
    const parent = agentOf(w, 'alpha-1')
    await parent.must('close_run', obsolete(w, await revision(w)))
    listOf(w, ALPHA).set('decision', request('New terminal?'))
    await tell(w, ALPHA)
    const fresh = await w.person.inbox().item('New terminal?')
    expect(fresh.dismissed).not.toBe(fresh.entered!)
    expect(fresh.answered).toBeUndefined()
  })
  define('Beta can read the run but cannot retire Alpha’s decision', async w => {
    const beta = agentOf(w, 'beta-1')
    const args = obsolete(w, String(w.kept.get('revision')))
    const read = await beta.must('read_orchestration')
    expect(read).not.toContain(args.retire)
    const result = await beta.call('close_run', args)
    expect(result.failed).toBe(true)
    expect(result.text).not.toContain('Terminal?')
    expect((await w.person.inbox().item('Terminal?')).dismissed).toBeNull()
  })
  define('Login replaces the obsolete child request with the same timestamp', async w => {
    listOf(w, ALPHA).set('decision', request('Which branch?'))
    await tell(w, ALPHA)
  })
  define('the old revision cannot retire the new question or a permission prompt', checkStaleRevision)
})
