import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'

import { DropdownMenuRadioGroup } from '@/components/ui/dropdown-menu.tsx'
import { SORTS, SORT_WORDS, type Picker, type PickerSort } from '@/shared/pickerOrder.ts'
import { loadVisits, setSort, usePickerSort } from '@/host/pickerStore.ts'

/**
 * The order of one of the bar's lists — the projects, the kehikot, the spaces: "A–Z" or "Recent", one two-part
 * switch at the top of the list, with the same words and look in all three. Each list keeps its own choice.
 *
 * Where it stands differs, as a row's does (`MenuRow`): in a Radix menu (`kind: 'menu'`) its two parts are the
 * menu's own radio items, because a menu takes the keyboard — Tab never leaves it — and only its items are reached
 * by the arrow keys; each press keeps the menu open, so the list is seen reordering. In a popover (`kind: 'list'`)
 * they are a radio group of two buttons, one tab stop, Left and Right moving between them. The state is announced
 * twice: each part says it is checked, and a status line says the order in words. In a menu that line is drawn in
 * the document's body: a menu holds only its items and their groups (`owned-roles`, docs/ui-rules.md).
 */
export function SortSwitch({
  picker,
  label,
  kind = 'menu',
  recentSays,
}: {
  picker: Picker
  /** What the list holds, in words: "projects", "spaces". */
  label: string
  kind?: 'menu' | 'list'
  /** What Recent means in this list, when it means more than the latest visit. */
  recentSays?: string
}) {
  const sort = usePickerSort(picker)
  /* Read again as the list opens: what another window visited since is in it. */
  useEffect(() => {
    void loadVisits()
  }, [])
  const pick = (next: PickerSort) => {
    if (next !== sort) void setSort(picker, next).catch(() => undefined)
  }
  const says = (one: PickerSort) => (one === 'recent' && recentSays ? recentSays : SORT_WORDS[one].says)
  const status = (
    <span role="status" className="sr-only" data-sort-said={picker}>
      {label} ordered {says(sort)}
    </span>
  )
  const part = (one: PickerSort) => `flex min-w-0 flex-1 cursor-default items-center justify-center truncate rounded-sm px-2 py-1 text-[11px] outline-hidden select-none ${one === sort ? 'bg-background font-medium shadow-sm' : 'text-muted-foreground'}`
  return (
    <div data-sort-switch={picker} className="px-1 pb-1">
      {kind === 'menu' ? (
        <DropdownMenuRadioGroup value={sort} onValueChange={(value) => pick(value as PickerSort)} aria-label={`order of ${label}`} className="bg-muted flex gap-0.5 rounded-md p-0.5">
          {SORTS.map((one) => (
            <DropdownMenuPrimitive.RadioItem key={one} value={one} data-order={one} onSelect={(event) => event.preventDefault()} title={says(one)} className={`focus:bg-accent focus:text-accent-foreground ${part(one)}`}>
              {SORT_WORDS[one].label}
            </DropdownMenuPrimitive.RadioItem>
          ))}
        </DropdownMenuRadioGroup>
      ) : (
        <div
          role="radiogroup"
          aria-label={`order of ${label}`}
          className="bg-muted flex gap-0.5 rounded-md p-0.5"
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            const next = SORTS.find((one) => one !== sort) ?? sort
            pick(next)
            event.currentTarget.querySelector<HTMLElement>(`[data-order="${next}"]`)?.focus()
          }}
        >
          {SORTS.map((one) => (
            <button key={one} type="button" role="radio" aria-checked={sort === one} tabIndex={sort === one ? 0 : -1} data-order={one} title={says(one)} onClick={() => pick(one)} className={`focus-visible:ring-ring/60 focus-visible:ring-1 ${part(one)}`}>
              {SORT_WORDS[one].label}
            </button>
          ))}
        </div>
      )}
      {kind === 'menu' && typeof document !== 'undefined' ? createPortal(status, document.body) : status}
    </div>
  )
}
