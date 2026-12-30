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
assert.deepEqual(calls, [])
const held = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter', repeat: true })
button('clear').dispatchEvent(held)
assert.ok(held.defaultPrevented)
draw('Clear four')
await click('clear')
assert.deepEqual(calls, ['clear'])
root.unmount()
