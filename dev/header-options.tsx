import '../src/index.css'
import { Root, Trigger } from '@radix-ui/react-dropdown-menu'
import { createRoot } from 'react-dom/client'
import { MenuGroups, type Pressable } from '../src/canvas/HeaderRow.tsx'
import { DropdownMenuContent } from '../src/components/ui/dropdown-menu.tsx'
import { TooltipProvider } from '../src/components/ui/tooltip.tsx'
import { menusOf } from '../src/shared/header.ts'

const menu = menusOf([{
  kind: 'switch', id: 'view', label: 'View', agents: false, value: 'a',
  options: [
    { id: 'a', label: 'First' },
    { id: 'b', label: 'Second', token: 'rev', edit: { text: 'Second' }, remove: { confirm: 'Keep history.' } },
  ],
}])[0]!

// Keep the offer after success so a normal selection can follow the same gesture.
const calls: unknown[] = []
Object.assign(window, { calls })
const rows: Pressable = {
  pending: [], said: null, armed: null, closing: { current: 'dismissed' }, arm() {}, disarm() {}, keyboard() {},
  press(item, value, then, action) {
    calls.push({ item: item.id, value, ...action })
    then?.({ ok: true, why: '' })
  },
}

createRoot(document.getElementById('root')!).render(
  <TooltipProvider><Root open><Trigger>Menu</Trigger>
    <DropdownMenuContent className="w-72">
      <MenuGroups menu={menu} alone rows={rows} />
    </DropdownMenuContent>
  </Root></TooltipProvider>,
)
