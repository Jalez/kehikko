import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'
import type { Kehikot } from '../harness/world.ts'

const module = 'kehikot.alpha'
const session = 'conversation-1'
const question = (label: string, since: number) => ({
  id: session + ':decision', session, state: 'attention' as const, label, since,
  event: 'needs-decision', question: { text: label, to: { module, session } },
})
const first = question('Which file?', 1000)
const next = question('Which folder?', 6000)
const reply = { id: session, session, state: 'working' as const, label: 'Writing', since: 1001 }
const finish = { ...reply, state: 'done' as const, label: 'Finished', since: 5000 }

export const singleDecisionSteps = defineSteps<Kehikot>((define) => {
  define('Alpha reports a single decision for its conversation', async w => {
    const events = [{ id: first.event, says: 'Needs a decision', state: first.state }]
    await w.host.addModule(module, 'Alpha', { STANDIN_EVENTS: JSON.stringify(events) })
    await w.host.placeConversation(module, 'inbox-' + '7'.repeat(26), session, [])
    expect(await w.person.modules()).toContain(module)
    await w.person.inbox().moduleSays(module, 'Alpha', [first])
  })
  define('the same turn makes another model call', w =>
    w.person.inbox().moduleSays(module, 'Alpha', [first, reply]))
  define('the turn finishes four seconds after asking', w =>
    w.person.inbox().moduleSays(module, 'Alpha', [first, finish]))
  define('the single decision still needs me', async w => {
    const item = await w.person.inbox().item(first.label)
    expect(item.named?.id).toBe(first.event)
    expect(item.dismissed).toBeNull()
    expect(item.answered).toBeUndefined()
    expect(item.state).toBe('attention')
  })
  define('the host restarts and Alpha repeats both updates', async w => {
    await w.host.restart()
    expect(await w.person.modules()).toContain(module)
    for (const row of [reply, finish]) await w.person.inbox().moduleSays(module, 'Alpha', [first, row])
  })
  define('Alpha withdraws the decision after I type my answer', w =>
    w.person.inbox().moduleSays(module, 'Alpha', [finish]))
  define('Alpha goes silent', async w => {
    const { id: project } = await w.person.project()
    const result = await w.host.fetch('/host/inbox/report', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: w.host.pageOrigin },
      body: JSON.stringify({ project, module, name: 'Alpha', silent: true }),
    })
    expect(result.ok).toBe(true)
  })
  define('Alpha replaces its single decision before my answer arrives', async w => {
    const box = w.person.inbox()
    const { id, entered } = await box.item(first.label)
    await box.moduleSays(module, 'Alpha', [next])
    expect(await box.sendWords('answer', { module, item: id, entered, answer: 'First file' })).toBe(false)
    const replacement = await box.item(next.label)
    expect(replacement.dismissed).toBeNull()
    expect(replacement.answered).toBeUndefined()
  })
  define('I answer the replacement decision', async w => {
    const box = w.person.inbox()
    const { id, entered } = await box.item(next.label)
    expect(await box.sendWords('answer', { module, item: id, entered, answer: 'Docs' })).toBe(true)
    await box.moduleSays(module, 'Alpha', [next])
    expect((await box.item(next.label)).answered?.entered).toBe(entered!)
  })
  define('I dismiss the single decision and Alpha repeats it', async w => {
    const box = w.person.inbox()
    await box.dismiss(first.label)
    await box.moduleSays(module, 'Alpha', [first, finish])
    const item = await box.item(first.label)
    expect(item.dismissed).toBe(item.entered!)
    expect(item.answered).toBeUndefined()
  })
})
