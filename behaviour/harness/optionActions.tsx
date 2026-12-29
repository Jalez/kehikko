import assert from 'node:assert/strict'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { Pressable } from '../../src/canvas/HeaderRow.tsx'

GlobalRegistrator.register()
const { createRoot } = await import('react-dom/client')
const { flushSync } = await import('react-dom')
const { MenuGroups } = await import('../../src/canvas/HeaderRow.tsx')
const { menusOf } = await import('../../src/shared/header.ts')
const { keepOptionMenu } = await import('../../src/canvas/OptionRow.tsx')
const { Root, Trigger, Content } = await import('@radix-ui/react-dropdown-menu')
const { TooltipProvider } = await import('../../src/components/ui/tooltip.tsx')
const option = { id: 'b', label: 'Second', token: 'rev', edit: { text: ' First ' }, remove: { confirm: 'Keep history.' } }
const calls: unknown[] = []
let finish: Parameters<Pressable['press']>[2]
const rows: Pressable = {
  pending: [], said: null, armed: null, closing: { current: 'dismissed' }, arm() {}, disarm() {}, keyboard() {},
  press(item, value, then, action) {
    calls.push({ item: item.id, value, ...action })
    finish = then
  },
}
const root = createRoot(document.body.appendChild(document.createElement('div')))
function draw(token = 'rev', pending: string[] = []) {
  const menu = menusOf([{ kind: 'switch', id: 'view', label: 'View', agents: false, value: 'a', options: [
    { ...option, id: 'a', label: 'First', token: 'other' }, { ...option, token },
  ] }])[0]!
  flushSync(() => root.render(<TooltipProvider><Root open><Trigger>Menu</Trigger><Content onEscapeKeyDown={keepOptionMenu}>
    <MenuGroups menu={menu} alone rows={{ ...rows, pending }} />
  </Content></Root></TooltipProvider>))
}
const get = (selector: string) => document.querySelector<HTMLElement>(selector)!
const click = (selector: string) => flushSync(() => get(selector).click())
function key(selector: string, key: string, shiftKey = false) {
  const target = get(selector)
  target.focus()
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, shiftKey })
  flushSync(() => target.dispatchEvent(event))
  assert.ok(event.defaultPrevented)
}
const second = '[data-option="b"]'
draw()
click('[data-option="a"]')
assert.deepEqual(calls, [{ item: 'view', value: 'a' }])
key(second, 'F2')
assert.equal(document.querySelector('input')?.maxLength, 200)
key('input', 'Tab', true)
assert.equal(document.activeElement?.textContent, 'Cancel')
key('input', 'Escape')
await new Promise(requestAnimationFrame)
assert.ok(document.activeElement === get(second))
click('[aria-label="Edit Second"]')
draw('changed')
assert.equal(document.querySelector('input'), null)
draw()
key(second, 'Tab')
assert.ok(document.activeElement === get('[data-edit-option][aria-label="Edit Second"]'))
key('[aria-label="Edit Second"]', 'Enter')
const input = get('input')
Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, ' Updated ')
flushSync(() => input.dispatchEvent(new Event('input', { bubbles: true })))
key('input', 'Enter')
draw('rev', ['view'])
assert.ok(document.activeElement === input)
click('button[type=submit]')
assert.deepEqual(calls.slice(1), [{ item: 'view', value: 'b', token: 'rev', optionAction: 'edit', text: 'Updated' }])
draw()
flushSync(() => finish?.({ ok: true, why: '' }))
key(second, 'Delete')
assert.ok(get('[role=alert]').textContent?.includes('Delete Second? Keep history.'))
click('form button')
assert.equal(calls.length, 2)
click('[aria-label="Delete Second"]')
click('form button[aria-describedby]')
assert.deepEqual(calls.slice(2), [{ item: 'view', value: 'b', token: 'rev', optionAction: 'delete' }])
root.unmount()
