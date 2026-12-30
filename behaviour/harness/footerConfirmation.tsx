import assert from 'node:assert/strict'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { footerItemsSchema } from 'kehikot-module-protocol'

GlobalRegistrator.register()
const { createRoot } = await import('react-dom/client')
const { flushSync } = await import('react-dom')
const { FooterBar } = await import('../../src/canvas/FooterBar.tsx')
const { TooltipProvider } = await import('../../src/components/ui/tooltip.tsx')
const root = createRoot(document.body.appendChild(document.createElement('div')))
const calls: string[] = []
function draw(label: string) {
  const items = footerItemsSchema.parse([label, 'Reset'].map((name, i) => ({
    kind: 'run', id: i ? 'reset' : 'clear', label: name, confirm: true,
  })))
  flushSync(() => root.render(<TooltipProvider><FooterBar name="Example" items={items}
    onPress={async ({ item }) => {
      calls.push(item)
      return { ok: true, why: '' }
    }} /></TooltipProvider>))
}
const button = (id: string) => document.querySelector<HTMLButtonElement>(`[data-footer-item="${id}"]`)!
async function click(id: string) {
  flushSync(() => button(id).click())
  await Bun.sleep(0)
}
draw('Clear three')
await click('clear')
assert.equal(button('clear').dataset.armed, 'true')
draw('Clear four')
assert.equal(button('clear').dataset.armed, undefined)
await click('clear')
await click('reset')
assert.equal(button('clear').dataset.armed, undefined)
await click('clear')
assert.equal(calls.length, 0)
const held = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', repeat: true })
button('clear').dispatchEvent(held)
assert.ok(held.defaultPrevented)
draw('Clear four')
await click('clear')
assert.deepEqual(calls, ['clear'])
root.unmount()

// Footer presses cannot carry a header option pass, even in the overflow menu.
const { footerMenuItems, footerPressing, footerRow } = await import('../../src/shared/footer.ts')
const options = [{ id: 'b', label: 'Second', detail: 'Details', token: 'rev', edit: { text: 'Old' }, remove: { confirm: 'Remove?' } }]
const choices = footerItemsSchema.parse([{ kind: 'go', id: 'view', label: 'View', options, menu: true }])
const menu = footerMenuItems(footerRow(choices, 400).overflow)
assert.ok(menu[0]?.kind === 'go')
assert.deepEqual(menu[0].options, [{ id: 'b', label: 'Second', detail: 'Details' }])
for (const optionAction of ['edit', 'delete'] as const) {
  const result = await footerPressing(choices, { item: 'view', value: 'b', optionAction, token: 'rev',
    ...(optionAction === 'edit' ? { text: 'New' } : {}) }, 'Example', () => assert.fail('sent a header action'))
  assert.equal(result.ok, false)
}
await footerPressing(choices, { item: 'view', value: 'b' }, 'Example', async press => {
  calls.push(press.value as string)
  return { ok: true, why: '' }
})
assert.deepEqual(calls, ['clear', 'b'])
