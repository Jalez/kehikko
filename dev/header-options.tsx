import '../src/index.css'
import { Root, Trigger } from '@radix-ui/react-dropdown-menu'
import { createRoot } from 'react-dom/client'
import { MenuGroups, type Pressable } from '../src/canvas/HeaderRow.tsx'
import { DropdownMenuContent } from '../src/components/ui/dropdown-menu.tsx'
import { TooltipProvider } from '../src/components/ui/tooltip.tsx'
import { menusOf } from '../src/shared/header.ts'

const nested = location.search === '?nested'
const menu = menusOf([{
  kind: 'switch', id: 'view', label: 'View', agents: false, value: 'a',
  options: [
    { id: 'a', label: 'First' },
    ...Array.from({ length: nested ? 24 : 0 }, (_, i) => ({ id: 'extra-' + i, label: 'Extra ' + i })),
    { id: 'b', label: 'Second', token: 'rev', edit: { text: 'Second' }, remove: { confirm: 'Keep history.' } },
  ],
}, { kind: 'toggle', id: 'resume', label: 'Resume', checked: true }])[0]!

// Keep the offer after success so a normal selection can follow the same gesture.
const calls: unknown[] = []
Object.assign(window, { calls })
const rows: Pressable = {
  pending: [], said: null, armed: null, closing: { current: 'dismissed' }, arm() {}, disarm() {}, keyboard() {},
  press(item, value, then, action) {
    calls.push({ item: item.id, value, ...action })
    if (nested && action?.optionAction === 'delete') {
      const why = 'Wait for the previous change to finish.'
      then?.({ ok: false, why })
      rows.said = { item: item.id, menu: 'view', tone: 'refused', text: why }
      draw()
      return
    }
    then?.({ ok: true, why: '' })
  },
}

const root = createRoot(document.getElementById('root')!)
function draw() {
  root.render(
    <TooltipProvider><Root open><Trigger>Menu</Trigger>
      <DropdownMenuContent className="w-72">
        <MenuGroups menu={menu} alone={!nested} rows={rows} />
      </DropdownMenuContent>
    </Root></TooltipProvider>,
  )
}
draw()
