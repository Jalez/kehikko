/** Synthetic host navigation: no module service or agent process is started. */
import assert from 'node:assert/strict'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { tellArrived } from '../../src/app/goArrived.ts'
import { useSpaceMoves } from '../../src/app/useSpaceKehikot.ts'
import { useGoToPlace } from '../../src/canvas/useGoToPlace.ts'
import { trackLandingKeys } from '../../src/host/goToIt.ts'
import { Presses, type Landing, type Pressable } from '../../src/host/presses.ts'
import { applyList } from '../../src/shared/inbox.ts'

GlobalRegistrator.register()
trackLandingKeys()
const { createRoot } = await import('react-dom/client')
const { flushSync } = await import('react-dom')
const root = createRoot(document.body.appendChild(document.createElement('div')))

const module = 'sample.agent'
const entry = applyList([], module, 'Agent', [{
  id: 'question-42', state: 'attention', label: 'Which test suite?', session: 'session-9',
  question: { text: 'Which test suite?', to: { module, session: 'session-9' } }, place: { epic: 'work', kehikko: 'target' },
}], { now: 1 }).puts[0]!
const presses = new Presses()
const events: string[] = []
let ready = false
let note = ''
const page: Pressable = {
  clear() {}, refresh() {},
  walk: async () => ({ found: false, why: '' }),
  item: async () => ({ ok: false, why: '' }),
  protocol: '2.219.0',
  canOpenConversation: () => ready,
  opened(item, landing: Landing | undefined) {
    events.push(item)
    assert(landing?.go)
    landing.heard('none', 'Synthetic frame declined')
  },
  focus: () => events.push('focus'),
}

let go!: () => void
let normalOpen!: () => void
let finishMove!: () => void
let destination = false
let ordinarySpace: string[] | undefined
const canvases = { current: [] }

function Harness() {
  const ordinary = useSpaceMoves({
    projectId: 1, canvasesRef: canvases, subjects: {}, setOpenId() {},
    changeSubject: edit => { ordinarySpace = edit.space?.ids },
  })
  normalOpen = () => ordinary.toSpace({ space: { ids: ['work'] } })
  const navigation = useGoToPlace({
    here: { project: 1, epic: destination ? 'work' : 'before', parts: [], kehikko: destination ? 'target' : 'source' },
    targetOf: () => ({ project: 1, epics: ['before', 'work'], kehikot: [
      { key: 'source', name: 'Source', modules: [module] },
      { key: 'target', name: 'Target', modules: [module] },
    ] }),
    switchProject: () => assert.fail('Unexpected project switch'),
    openKehikko: () => assert.fail('Layout and space should change together'),
    goto: ({ epic, kehikko }) => {
      assert.equal(epic, 'work')
      assert.equal(kehikko, 'target')
      finishMove = () => { destination = true; draw() }
      return { outcome: 'moved', why: '' }
    },
    highlight() {},
    arrived(entry, later, project, stillThere) {
      const tell = tellArrived(presses, entry, [entry], project, said => { note = said })
      if (later) {
        const finish = finishMove
        finishMove = () => { finish(); tell(stillThere) }
      } else tell(stillThere)
    },
  })
  go = () => navigation.go(entry, 1)
  return null
}

const draw = () => flushSync(() => root.render(<Harness />))
draw()

// The source has a ready instance of the same module. It must not get the target's item.
presses.join(module, { ...page, canOpenConversation: () => true, opened: () => assert.fail('Source received the item') })
go()
presses.leave(module)
finishMove()
assert.deepEqual(events, [])

// First the destination frame mounts, then its document answers.
presses.join(module, page)
await Bun.sleep(125)
assert.deepEqual(events, [])
ready = true
await Bun.sleep(125)
assert.deepEqual(events, ['question-42', 'focus'])
assert.match(note, /still waits for you/)

// Pressing the item again on an already visible canvas sends exactly once, immediately.
events.length = 0
window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter' }))
go()
assert.deepEqual(events, ['question-42'])
window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter' }))
assert.deepEqual(events, ['question-42', 'focus'])

// A delayed handoff ends when the person leaves its destination.
events.length = 0
ready = false
go()
destination = false
draw()
ready = true
await Bun.sleep(125)
assert.deepEqual(events, [])

// Plain space opening changes subject and carries no Inbox item, even with a ready agent frame.
flushSync(normalOpen)
assert.deepEqual(ordinarySpace, ['work'])
assert(presses.focus(module))
assert.deepEqual(events, ['focus'])
root.unmount()
