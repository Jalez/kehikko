import { ChevronUp, Copy, LayoutTemplate, Settings, Trash2 } from 'lucide-react'
import { useRef, useState } from 'react'

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu.tsx'
import type { Canvas } from '@/shared/canvases.ts'
import { openKehikkoSettings } from '@/host/kehikkoSettingsClient.ts'
import { duplicateKehikko, openSaveLayout } from '@/host/onboardingClient.ts'
import { kehikkoVisitKey, ordered } from '@/shared/pickerOrder.ts'
import { usePickerSort, useVisits } from '@/host/pickerStore.ts'
import { SortSwitch } from './SortSwitch.tsx'
import { IconButton } from './IconButton.tsx'
import { removeKey, renameKey } from './Menu.tsx'

export function useKehikkoOrder(canvases: readonly Canvas[]): { listed: Canvas[]; sort: string } {
  const sort = usePickerSort('kehikot')
  const visits = useVisits()
  const listed = ordered(canvases, sort, (one) => one.name, (one) => (one.key === undefined || one.project === null ? undefined : visits.kehikot[kehikkoVisitKey(one.project, one.key)]))
  return { listed, sort }
}

export function KehikkoMenu({ canvas, current, alone, shown, onMenu, onDelete }: {
  canvas: Canvas
  current: boolean
  alone: boolean
  shown: boolean
  onMenu(shown: boolean): void
  onDelete(id: number): void
}) {
  const [armed, setArmed] = useState(false)
  const tap = useMenuTap(() => {
    setArmed(false)
    onMenu(true)
  })
  const remove = useRef<HTMLDivElement>(null)
  const confirm = () => {
    onMenu(false)
    onDelete(canvas.id)
  }
  const settings = () => setTimeout(() => openKehikkoSettings('general', undefined, canvas.id), 0)
  return (
    <DropdownMenu open={shown} onOpenChange={(next) => {
      setArmed(false)
      onMenu(next)
    }}>
      <DropdownMenuTrigger asChild>
        <IconButton
          side="top"
          label={`Actions for ${canvas.name}`}
          data-kehikko-menu={canvas.id}
          data-tour={current ? 'kehikko' : undefined}
          look="bare"
          className="focus-visible:outline-ring grid size-6 shrink-0 place-items-center rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2"
          onKeyDown={renameKey(settings)}
          {...tap}
        >
          <ChevronUp aria-hidden className="size-3.5 [@media(hover:hover)_and_(pointer:fine)]:opacity-0 group-hover/kehikko:opacity-100 group-has-[:focus-visible]/kehikko:opacity-100 group-has-[[aria-expanded=true]]/kehikko:opacity-100" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" aria-label={canvas.name}
        className="max-h-[60vh] w-60 max-w-(--radix-dropdown-menu-content-available-width) overflow-auto"
        onKeyDown={(event) => {
          renameKey(() => {
            onMenu(false)
            settings()
          })(event)
          removeKey({
            armed,
            disabled: alone,
            onArm: () => {
              remove.current?.focus()
              setArmed(true)
            },
            onConfirm: confirm,
          })(event)
        }}>
        <DropdownMenuItem onSelect={() => duplicateKehikko(canvas)} data-duplicate-kehikko-item="">
          <Copy /> Duplicate
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={settings} data-kehikko-settings-row={canvas.id}>
          <Settings /> Settings <span className="ml-auto text-xs">F2</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openSaveLayout(canvas)} disabled={!canvas.placements.length} data-save-layout-item="">
          <LayoutTemplate /> Save as layout ({canvas.placements.length})
        </DropdownMenuItem>
        <DropdownMenuItem ref={remove} disabled={alone} variant="destructive"
          onBlur={() => setArmed(false)}
          onKeyDown={(event) => {
            if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
          }}
          onSelect={(event) => {
            if (armed) onDelete(canvas.id)
            else {
              event.preventDefault()
              setArmed(true)
            }
          }}
        >
          <Trash2 /> <span aria-live="polite" className="break-all">{alone ? 'Cannot delete the only kehikko' : armed ? `Confirm delete “${canvas.name}”` : 'Delete'}</span>
        </DropdownMenuItem>
        {!alone && <SortSwitch picker="kehikot" label="kehikot" />}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Wait for a tap so a swipe starting on the caret can still move through the reel. */
function useMenuTap(open: () => void) {
  const touch = useRef(false)
  return {
    onPointerDown(event: React.PointerEvent) {
      touch.current = event.pointerType === 'touch'
      if (touch.current) event.preventDefault()
    },
    onClick() {
      if (!touch.current) return
      touch.current = false
      open()
    },
  }
}
