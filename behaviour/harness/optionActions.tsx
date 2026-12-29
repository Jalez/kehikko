import assert from 'node:assert/strict'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { Pressable } from '../../src/canvas/HeaderRow.tsx'

GlobalRegistrator.register()
const { createRoot } = await import('react-dom/client')
const { flushSync } = await import('react-dom')
const { OptionRow } = await import('../../src/canvas/OptionRow.tsx')
const { Root, Trigger, Content } = await import('@radix-ui/react-dropdown-menu')
const { TooltipProvider } = await import('../../src/components/ui/tooltip.tsx')
const option = { id: 'b', label: 'Second', token: 'rev', edit: { text: ' First ' }, remove: { confirm: 'Keep history.' } }
const calls: unknown[] = []
const rows: Pressable = {
  pending: [], said: null, armed: null, closing: { current: 'dismissed' }, arm() {}, disarm() {}, keyboard() {},
  press(item, value, then, action) {
    calls.push({ item: item.id, value, ...action })
    then?.({ ok: true, why: '' })
  },
}
const root = createRoot(document.body.appendChild(document.createElement('div')))
flushSync(() => root.render(<TooltipProvider><Root open><Trigger>Menu</Trigger><Content>
  <OptionRow item={{ kind: 'go', id: 'view', label: 'View', agents: false, options: [option] }}
    option={option} rows={rows}>Second</OptionRow>
</Content></Root></TooltipProvider>))
const click = (selector: string) => flushSync(() => document.querySelector<HTMLElement>(selector)!.click())
click('[aria-label="Edit Second"]')
assert.equal(document.querySelector('input')?.maxLength, 200)
click('button[type=submit]')
assert.deepEqual(calls, [{ item: 'view', value: 'b', token: 'rev', optionAction: 'edit', text: 'First' }])
click('[aria-label="Delete Second"]')
assert.ok(document.querySelector('[role=alert]')?.textContent?.includes('Keep history.'))
click('form button')
assert.equal(calls.length, 1)
click('[aria-label="Delete Second"]')
click('button[aria-describedby]')
assert.deepEqual(calls[1], { item: 'view', value: 'b', token: 'rev', optionAction: 'delete' })
root.unmount()
