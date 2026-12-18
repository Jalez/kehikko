import '@/index.css'

import { useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { headerItemsSchema } from 'kehikot-module-protocol'

import { ContainerHeader } from '@/canvas/ContainerHeader.tsx'
import { useFeedback } from '@/canvas/Feedback.tsx'
import { foldAct } from '@/canvas/FoldControl.tsx'
import { frameEntriesOf, helpEntriesOf } from '@/canvas/HeaderMenus.tsx'
import { TooltipProvider } from '@/components/ui/tooltip.tsx'
import { fitFor } from '@/host/headerFit.ts'
import { FOLD_IN_MENU_BELOW, layoutOf, modeFor, pinsFor, roomFor, signalFormFor } from '@/host/headerOffer.ts'

/*
 * One container header, the real `ContainerHeader`, as wide as the window, for the screenshot workflow
 * (`dev/visual/header-signal.shots.mjs`): an agent module whose other conversation in this space is working,
 * declaring its conversation chooser, a run, and the signal (protocol 2.197.0). `?folded=1` folds it;
 * `&signal=0` declares it without the signal; `&theme=light` for the light theme. Nothing is fetched: a press
 * answers taken.
 */
const params = new URLSearchParams(location.search)
const folded = params.get('folded') === '1'
const signal = params.get('signal') !== '0'
const width = window.innerWidth
const nothing = () => {}

const items = headerItemsSchema.parse([
  { kind: 'switch', id: 'conversation', label: 'Conversation: Fix the login', icon: 'list', options: [{ id: 'a', label: 'Fix the login' }, { id: 'b', label: 'Write the connector' }], value: 'a' },
  { kind: 'run', id: 'told', label: 'What this conversation was told', icon: 'scroll-text' },
  ...(signal ? [{ kind: 'run', id: 'working-elsewhere', label: 'Switch to “Write the connector”, working', icon: 'activity', signal: { words: '1 other working', short: '1' }, pinned: true }] : []),
])

const presence = { id: 'kehikot.claude', at: 'http://127.0.0.1:7990', condition: 'ready', reached: true, name: 'Claude', line: '', dir: '/somewhere/claude', run: 1_700_000_000_000, agent: { kind: 'untold' } }

function Harness() {
  const feedback = useFeedback(presence.id)
  const grip = useRef<HTMLElement>(null)
  /* As `Container` works it out: the rest of the header at the width the signal leaves it (`roomFor`), and the fold
     button a row of the "⋯" under `FOLD_IN_MENU_BELOW` of that. */
  const room = roomFor(width, items)
  const fold = room !== null && room < FOLD_IN_MENU_BELOW ? { ...foldAct({ collapsed: folded, rows: 1, onCollapse: nothing }), shut: folded } : undefined
  const frameParts = { module: presence.id, name: 'Claude', feedback, agent: undefined, onTools: nothing, prompted: false, onPrompts: nothing, fold, onRemove: nothing }
  const layout = layoutOf({ items, frame: frameEntriesOf(frameParts), help: helpEntriesOf(frameParts), controls: [] }, modeFor(room), pinsFor(room), folded ? 1 : 0, signalFormFor(width))
  return (
    <div className="bg-background text-foreground min-h-screen p-0" data-module={presence.id}>
      <ContainerHeader
        grip={grip}
        presence={presence as never}
        showing={{ kind: 'page' } as never}
        name="Claude"
        nameTitle="Claude · 1.0.0"
        fit={fitFor(room)}
        revealed={false}
        layout={layout}
        items={items}
        frameParts={frameParts as never}
        feedback={feedback}
        standing={null}
        pressing={{ said: null, running: false }}
        footerDrawn={false}
        selected={false}
        onSelect={nothing}
        activity={null}
        canvas={null}
        version={null}
        current={null}
        onVersion={nothing}
        onPress={async () => ({ ok: true, why: '' })}
        pressNote={null}
        reloaded={null}
        onReloadSeen={nothing}
        filters={[]}
        chosen={{}}
        onChoose={nothing}
        onEverything={nothing}
        clear={null}
        onClear={nothing}
        refresh={undefined}
        refreshEvery={null}
        onRefresh={nothing}
        onRefreshEvery={nothing}
        kehikko="development"
        space={null}
        collapsed={folded}
        tiled={false}
        onTile={nothing}
        collapseMakes="fold"
        foldedBy={null}
        foldRows={1}
        onCollapse={nothing}
        onRemove={nothing}
      />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <TooltipProvider>
    <Harness />
  </TooltipProvider>,
)
