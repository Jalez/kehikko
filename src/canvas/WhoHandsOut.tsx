import { Hourglass, MessageCircleQuestion } from 'lucide-react'
import { lazy, Suspense, useCallback, useState } from 'react'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.tsx'
import { WHO_ASKS } from '@/shared/spaces.ts'
import { IconButton } from './IconButton.tsx'
import { windowSaid } from './lazyPage.tsx'
import type { WhoPanelProps } from './WhoPanel.tsx'

const SAID = windowSaid(WHO_ASKS)
const Missing = () => (
  <p role="alert">
    {SAID.failed}{' '}
    <button type="button" className="underline" onClick={() => window.location.reload()}>
      {SAID.reload}
    </button>
  </p>
)
const Panel = lazy(() => import('./Windows.ts').then(({ WhoPanel }) => ({ default: WhoPanel }), () => ({ default: Missing })))

/**
 * The question in a space's header about who hands out its work (Jalez/kehikko#1175, #1176), there only while there is
 * one to ask (`ParentLine.asks`), or while what was pressed is still said. What it asks is `WhoPanel.tsx`.
 */
export function WhoHandsOut(props: Omit<WhoPanelProps, 'onDone'>) {
  const [open, setOpen] = useState(false)
  const done = useCallback(() => setOpen(false), [])
  const { asks } = props
  if (!asks && !open) return null
  const question = asks?.which ? 'which' : asks?.takeOver ? 'take-over' : 'left'
  const Icon = question === 'left' ? Hourglass : MessageCircleQuestion
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <IconButton label={WHO_ASKS} className={`size-6 shrink-0 ${question === 'left' ? '' : 'text-amber-600 dark:text-amber-400'}`} data-who-hands-out={question}>
          <Icon aria-hidden className="size-3.5" />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent aria-label={WHO_ASKS} align="start" collisionPadding={8} className="max-h-[min(28rem,var(--radix-popover-content-available-height))] w-[min(20rem,calc(100vw-1rem))] overflow-y-auto p-3 text-sm break-words" data-who-panel>
        <Suspense fallback={null}>
          <Panel {...props} onDone={done} />
        </Suspense>
      </PopoverContent>
    </Popover>
  )
}
