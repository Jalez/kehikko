/** Synthetic routing and module documents. There are no agent processes or service calls. */
import assert from 'node:assert/strict'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { contextSchema } from 'kehikot-module-protocol'
import { useInboxHandoff } from '../../src/app/goArrived.ts'
import { contextsBeforeSwitch, exactInboxShow, handoffContexts, questionsHere, useInboxSession } from '../../src/app/inboxSession.ts'
import { useSpaceMoves } from '../../src/app/useSpaceKehikot.ts'
import { ContainerActivity } from '../../src/canvas/Activity.tsx'
import { useGoToPlace } from '../../src/canvas/useGoToPlace.ts'
import { whileFrozen } from '../../src/host/frozenContext.ts'
import type { Here, Target } from '../../src/host/goToPlace.ts'
import { Presses, type Landing, type Pressable } from '../../src/host/presses.ts'
import { applyList } from '../../src/shared/inbox.ts'

GlobalRegistrator.register()
const ordinaryMode = process.argv[2] === 'ordinary'
const { createRoot } = await import('react-dom/client')
const { flushSync } = await import('react-dom')
const root = createRoot(document.body.appendChild(document.createElement('div')))

const module = 'sample.agent'
const entry = applyList([], module, 'Agent', [{
  id: 'session-9:decision:q1', state: 'attention', label: 'Which test suite?', session: 'session-9',
  question: { text: 'Which test suite?', to: { module, session: 'session-9' } }, place: { epic: 'work', kehikko: 'target' },
}], { now: 1 }).puts[0]!

const presses = new Presses()
const events: string[] = []
const calls: string[] = []
globalThis.fetch = Object.assign(async (input: RequestInfo | URL) => {
  calls.push(String(input))
  return Response.json({ ok: true })
}, globalThis.fetch)
let ready = false
let note = ''
let decline = true
let received: string | undefined
const page: Pressable = {
  clear() {}, refresh() {},
  walk: async () => ({ found: false, why: '' }),
  item: async () => ({ ok: false, why: '' }),
  protocol: '2.219.0',
  canOpenConversation: showAt => ready && received === showAt,
  opened(item, landing: Landing | undefined) {
    events.push(item)
    assert(landing?.go)
    if (decline) landing.heard('none', 'Synthetic frame declined')
    else landing.heard('question', '')
  },
  focus: () => events.push('focus'),
}

const target: Target = { project: 1, epics: ['before', 'work'], kehikot: [
  { key: 'source', name: 'Source', modules: [module, 'sample.other'] },
  { key: 'target', name: 'Target', modules: [module, 'sample.other'] },
] }
let layouts = target
const before: Here = { project: 1, epic: 'before', parts: [], kehikko: 'source' }
const destination: Here = { project: 1, epic: 'work', parts: [], kehikko: 'target' }
let here = before
let recorded = [entry]
let pendingShow: string | undefined
let go!: () => void
let normalOpen!: () => void
let ordinarySpace: string[] | undefined
const canvases = { current: [] }

function Harness() {
  const ordinary = useSpaceMoves({
    projectId: 1, canvasesRef: canvases, subjects: {}, setOpenId() {},
    changeSubject: edit => { ordinarySpace = edit.space?.ids; here = destination },
  })
  normalOpen = () => ordinary.toSpace({ space: { ids: ['work'] } })
  const [session, setSession] = useInboxSession(here)
  const handoff = useInboxHandoff(presses, {
    open: recorded, others: [], snapshotOf: () => recorded,
  }, 1, setSession, { current: fn => fn() }, said => { note = said })
  const exact = exactInboxShow(session, here, [{ i: module }, { i: 'sample.other' }])
  const context = contextSchema.parse({ projectPath: '/scratch/fixture' })
  const incoming = exact ? { [exact.module]: { ...context, show: exact.show } } : {}
  const frameContexts = handoffContexts({ 'sample.other': context }, incoming, exact?.module)
  assert.equal(frameContexts?.['sample.other']?.show, null)
  pendingShow = frameContexts?.[module]?.show?.at
  if (exact) {
    assert.equal(frameContexts?.[module]?.show?.id, 'session-9')
    assert.equal(contextsBeforeSwitch(frameContexts, module)?.[module]?.show, null)
    assert.equal(exactInboxShow(session, { ...here, project: 2 }, [{ i: module }]), null)
    assert.equal(exactInboxShow(session, { ...here, kehikko: 'source' }, [{ i: module }]), null)
    assert.equal(exactInboxShow(session, { ...here, epic: 'before' }, [{ i: module }]), null)
    assert.equal(exactInboxShow(session, here, [{ i: 'sample.other' }]), null)
    const routed = frameContexts?.[module]
    assert(routed)
    assert.equal(whileFrozen(context, routed)?.show?.id, 'session-9')
    assert.equal(whileFrozen({ ...context, projectPath: '/scratch/other' }, routed)?.show?.id, undefined)
  }
  const navigation = useGoToPlace({
    here,
    targetOf: () => layouts,
    switchProject: () => assert.fail('Unexpected project switch'),
    openKehikko: () => assert.fail('Layout and space should change together'),
    goto: ({ epic, kehikko }) => {
      assert.equal(epic, 'work')
      assert(kehikko === undefined || kehikko === 'target')
      here = kehikko === undefined ? { ...destination, kehikko: 'source' } : destination
      return { outcome: 'moved', why: '' }
    },
    highlight() {},
    arrived: handoff.arrived,
  })
  go = () => { handoff.cancel(); navigation.go(entry, 1) }
  const waiting = ordinaryMode ? questionsHere(recorded, here, target).get(module) : undefined
  return <ContainerActivity activity={null} onWaitingQuestion={waiting ? () => navigation.go(waiting, 1) : undefined} />
}

const draw = () => flushSync(() => root.render(<Harness />))
draw()

async function explicit() {
  // The source has a ready instance of the same module. It cannot get the destination's item.
  presses.join(module, { ...page, canOpenConversation: () => true, opened: () => assert.fail('Source received the item') })
  flushSync(go)
  presses.leave(module)
  assert(pendingShow, 'The intended session is available before the destination page mounts')
  received = pendingShow
  const first = received
  await Bun.sleep(350)
  assert.deepEqual(events, [])

  // First the destination frame mounts, then its document answers.
  presses.join(module, page)
  await Bun.sleep(125)
  assert.deepEqual(events, [])
  ready = true
  await Bun.sleep(125)
  assert.deepEqual(events, [entry.id, 'focus'])
  assert.match(note, /still waits for you/)

  // An already visible frame first receives the new show, then the item, then keyboard focus.
  decline = false
  events.length = 0
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter' }))
  flushSync(go)
  assert(pendingShow && pendingShow !== first)
  assert.deepEqual(events, [])
  received = pendingShow
  await Bun.sleep(125)
  assert.deepEqual(events, [entry.id])
  window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter' }))
  assert.deepEqual(events, [entry.id, 'focus'])

  // A delayed handoff ends when the person leaves its destination.
  events.length = 0
  ready = false
  flushSync(go)
  here = before
  draw()
  ready = true
  received = pendingShow
  await Bun.sleep(125)
  assert.deepEqual(events, [])
  assert.equal(pendingShow, undefined)

  // A replacement for the same item before the frame answers cancels the original handoff.
  here = destination
  draw()
  ready = false
  flushSync(go)
  received = pendingShow
  recorded = [{ ...entry, session: 'replacement', entered: 2 }]
  draw()
  assert.equal(pendingShow, undefined)
  ready = true
  await Bun.sleep(125)
  assert.deepEqual(events, [])

  // A missing destination may open the space, but cannot send the question to the source layout.
  recorded = [entry]
  layouts = { ...target, kehikot: [target.kehikot[0]!] }
  here = before
  draw()
  flushSync(go)
  assert.equal(pendingShow, undefined)
  assert.deepEqual(events, [])
}

async function ordinary() {
  decline = false
  // Ordinary space opening changes subject and carries no Inbox item. The header offers the asker only
  // in the exact space, and follows the recorded layout if the offer is pressed.
  ready = true
  presses.join(module, page)
  flushSync(normalOpen)
  draw()
  assert.deepEqual(ordinarySpace, ['work'])
  assert(presses.focus(module))
  assert.deepEqual(events, ['focus'])
  assert.equal(pendingShow, undefined)
  assert.equal(questionsHere([entry], { ...destination, kehikko: 'source' }, target).get(module)?.session, 'session-9')
  assert.equal(questionsHere([entry], before, target).size, 0)
  assert.equal(questionsHere([entry], destination, { ...target, kehikot: [target.kehikot[0]!] }).size, 0)
  assert.equal(questionsHere([{ ...entry, session: 'somebody-else' }], destination, target).size, 0)
  const offer = document.querySelector<HTMLButtonElement>('button[aria-label="Open waiting conversation"]')
  assert(offer)
  flushSync(() => offer.click())
  assert(pendingShow)
  received = pendingShow
  await Bun.sleep(125)
  assert.deepEqual(events, ['focus', entry.id, 'focus'])
}

if (ordinaryMode) await ordinary()
else await explicit()
assert.deepEqual(calls, [])
root.unmount()
