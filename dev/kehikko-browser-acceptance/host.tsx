import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { contextSchema } from 'kehikot-module-protocol'
import { useInboxHandoff } from './src/app/goArrived'
import { exactInboxShow, useInboxSession } from './src/app/inboxSession'
import { useGoToPlace } from './src/canvas/useGoToPlace'
import { bareWatcher, FramedView } from './src/canvas/FramedView'
import { ModuleFrame } from './src/canvas/ModuleFrame'
import { EventBus } from './src/host/events'
import type { Here, Target } from './src/host/goToPlace'
import { Presses } from './src/host/presses'
import type { FramedModule } from './src/host/registry'
import { applyList } from './src/shared/inbox'

const id = 'kehikot.claude'
const session = '00000000-0000-4000-8000-000000000001'
const question = 'Which synthetic suite?'
const item = session + ':decision:q1'
const projectPath = '/synthetic/acceptance'
const params = new URLSearchParams(location.search)
const origin = params.get('module')!
const missing = params.has('missing')
const entry = applyList([], id, 'Claude', [{
  id: item, state: 'attention', label: question, session,
  question: { text: question, to: { module: id, session } },
  place: { epic: 'work', kehikko: 'target' },
}], { now: 1 }).puts[0]!
const source: Here = { project: 1, epic: 'before', parts: [], kehikko: 'source' }
const destination: Here = { project: 1, epic: 'work', parts: [], kehikko: 'target' }
const layouts: Target = { project: 1, epics: ['before', 'work'], kehikot: [
  { key: 'source', name: 'Source', modules: [id] },
  ...(missing ? [] : [{ key: 'target', name: 'Target', modules: [id] }]),
] }
const presses = new Presses()
const bus = new EventBus()
const whenShown = { current: (fn: () => void) => fn() }
const manifest = {
  id, name: 'Claude', version: '1.0.0', summary: 'Synthetic browser fixture',
  icon: null, health: null, mcp: null, modes: [], extensions: { emits: [], consumes: [] },
  declares: { protocol: '>=2 <3', uses: [], storage: true },
  build: { protocol: '2.219.0' },
}
const watcher = bareWatcher()
const wire = (here: Here, show?: unknown) => contextSchema.parse({
  projectPath, epic: here.epic, kehikko: {
    id: here.kehikko === 'source' ? 1 : 2, key: here.kehikko, name: here.kehikko,
  }, ...(show ? { show } : {}),
})

function Fixture() {
  const [here, setHere] = useState(source)
  const [mounted, mount] = useState(false)
  const [standalone, showStandalone] = useState(false)
  const [entries, setEntries] = useState([entry])
  const [said, say] = useState('')
  const [landed, land] = useState('')
  const [route, setRoute] = useInboxSession(here)
  const handoff = useInboxHandoff(presses, { open: entries, others: [], snapshotOf: () => entries }, 1, setRoute, whenShown, say)
  const navigation = useGoToPlace({
    here, targetOf: () => layouts,
    switchProject: () => { throw Error('Unexpected project switch') },
    openKehikko: () => { throw Error('Expected space and layout to move together') },
    goto: ({ epic, kehikko }) => {
      if (epic !== 'work' || kehikko !== (missing ? undefined : 'target')) throw Error('Wrong destination')
      setHere(missing ? { ...destination, kehikko: 'source' } : destination)
      return { outcome: 'moved', why: '' }
    },
    highlight() {},
    arrived: handoff.arrived,
  })
  const exact = exactInboxShow(route, here, [{ i: id }])
  const framed = { ...manifest, entry: origin + '/receiver?place=' + here.kehikko } as FramedModule
  return <>
    <button onClick={() => { handoff.cancel(); navigation.go(entry, 1) }}>Go to it</button>
    <button onClick={() => mount(true)}>Mount destination</button>
    <button onClick={() => setEntries([{ ...entry, session: 'replacement', entered: 2 }])}>Replace question</button>
    <button onClick={() => showStandalone(true)}>Open standalone task</button>
    <output id="route">{exact?.show.id}</output>
    <output id="place">{here.epic}/{here.kehikko}</output>
    <output id="navigation">{navigation.note?.text}</output>
    <output id="status">{said}</output>
    <output id="landing">{landed}</output>
    {standalone ? <FramedView framed={framed} src={origin + '/app?session=' + session}
      title="Standalone Claude task" context={wire(destination)}
      land={{ item, keys: [], clear() { throw Error('Decision was cleared') }, done: result => land(result.landed) }}
      className="fixture-frame" /> : (here.kehikko === 'source' || mounted) &&
      <ModuleFrame key={here.kehikko} module={framed} context={wire(here, exact?.show)}
        canvas={{} as never} bus={bus} presses={presses} watcher={watcher}
        state={null} pinned={false} prompt={null} filters={{}} />}
  </>
}
createRoot(document.querySelector('#root')!).render(<Fixture />)
