import assert from 'node:assert/strict'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type { Pressable } from '../../src/canvas/HeaderRow.tsx'

GlobalRegistrator.register()
const { createRoot } = await import('react-dom/client')
const { flushSync } = await import('react-dom')
const { MenuGroups } = await import('../../src/canvas/HeaderRow.tsx')
const { menusOf } = await import('../../src/shared/header.ts')
const { keepOptionMenu } = await import('../../src/canvas/OptionRow.tsx')
const { DropdownMenuContent: Content } = await import('../../src/components/ui/dropdown-menu.tsx')
const { Root, Trigger } = await import('@radix-ui/react-dropdown-menu')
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
function draw(token = 'rev', pending: string[] = [], go = false) {
  const kind = go ? { kind: 'go' as const } : { kind: 'switch' as const, value: 'a' }
  const menu = menusOf([{ ...kind, id: 'view', label: 'View', agents: false, options: [
    { ...option, id: 'a', label: 'First', token: 'other' }, { ...option, token },
  ] }])[0]!
  flushSync(() => root.render(<TooltipProvider><Root open><Trigger>Menu</Trigger><Content onEscapeKeyDown={keepOptionMenu}>
    <MenuGroups menu={menu} alone rows={{ ...rows, pending }} />
  </Content></Root></TooltipProvider>))
}
const get = (selector: string) => document.querySelector<HTMLElement>(selector)!
const click = (selector: string) => flushSync(() => get(selector).click())
function pointerClick(selector: string) {
  flushSync(() => get(selector).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })))
}
function pointer(selector: string, type: 'pointerdown' | 'pointerup') {
  const target = get(selector)
  flushSync(() => target.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse',
  })))
}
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
pointer('form button', 'pointerdown')
pointer('form button', 'pointerup')
pointerClick('form button')
assert.equal(document.querySelector('form'), null)
assert.equal(calls.length, 2)
const remove = '[aria-label="Delete Second"]'
// A fresh item has no pointerdown when the gesture started elsewhere.
draw('fresh')
pointer(remove, 'pointerup')
assert.equal(calls.length, 2, 'release over Delete selected the row')
pointer(remove, 'pointerdown')
pointer(second, 'pointerup')
pointerClick(second)
assert.equal(calls.length, 2, 'drag off Delete clicked its parent')
pointer(remove, 'pointerdown')
draw('rev')
pointer(remove, 'pointerup')
pointerClick(second)
assert.equal(calls.length, 2, 'replacement row took the release')
pointer(remove, 'pointerdown')
pointer(remove, 'pointerup')
pointerClick(remove)
assert.equal(calls.length, 2)
pointer('form button[aria-describedby]', 'pointerdown')
draw('new')
assert.equal(document.querySelector('form'), null)
pointer(second, 'pointerup')
pointerClick(second)
assert.equal(calls.length, 2, 'withdrawn confirmation selected its replacement')
draw()
click(remove)
pointer('form button[aria-describedby]', 'pointerdown')
pointer('form button[aria-describedby]', 'pointerup')
pointerClick('form button[aria-describedby]')
assert.deepEqual(calls.slice(2), [{ item: 'view', value: 'b', token: 'rev', optionAction: 'delete' }])
flushSync(() => finish?.({ ok: true, why: '' }))
pointer(second, 'pointerdown')
pointer(second, 'pointerup')
pointerClick(second)
key(second, 'Enter')
assert.deepEqual(calls.slice(3), Array(2).fill({ item: 'view', value: 'b' }))
draw('go', [], true)
pointer(remove, 'pointerup')
pointer('[aria-label="Edit Second"]', 'pointerup')
assert.equal(calls.length, 5)
pointer(second, 'pointerup')
assert.deepEqual(calls.slice(5), [{ item: 'view', value: 'b' }])
// Agent Kit's grouped conversation switch, long enough to open a submenu.
const { headerItemsSchema, hostMessageSchema, pressPassResult, MESSAGE } = await import('kehikot-module-protocol')
const { PressPasses } = await import('../../server/page/pressPasses.ts')
const { pressMessage } = await import('../../src/host/pressMessage.ts')
const { pressingOption } = await import('../../src/shared/header.ts')
const confirm = 'Remove from this space? Conversation history will be kept.'
const items = headerItemsSchema.parse([{
  kind: 'switch', id: 'conversation', label: 'Conversations', icon: 'list', value: 'session-0',
  options: Array.from({ length: 7 }, (_, i) => ({
    id: 'session-' + i, label: 'Example ' + i, detail: 'Yesterday', token: 'nonce-' + i,
    group: i ? 'Other conversations here' : 'This kehikko’s conversation',
    edit: { text: 'Example ' + i }, remove: { confirm },
  })),
}, { kind: 'toggle', id: 'resume', label: 'Resume', checked: true }])
const menu = menusOf(items)[0]!
const passes = new PressPasses()
const why = 'Wait for the previous change to finish.'
let sent = 0
let result: Promise<void> | undefined
const nestedRows: Pressable = {
  ...rows,
  press(item, value, then, action) {
    result = pressingOption(() => items, { item: item.id, value, ...action }, true,
      async binding => passes.issue('kehikot.claude', item.id, binding), 'Example', async press => {
        sent++
        const message = hostMessageSchema.parse(pressMessage('p1', press))
        assert.ok(message.type === MESSAGE.OPTION_PRESS)
        const expected = { item: 'conversation', value: 'session-6', token: 'nonce-6', optionAction: 'delete' }
        assert.deepEqual(message, { ...expected, id: 'p1', type: MESSAGE.OPTION_PRESS, protocol: message.protocol, pass: message.pass })
        assert.deepEqual(pressPassResult.parse(passes.take(message.pass)), { person: true, module: 'kehikot.claude', ...expected })
        assert.deepEqual(passes.take(message.pass), { person: false })
        return { ok: false, why }
      }).then(came => {
        then?.(came)
        nestedRows.said = { item: item.id, menu: 'view', tone: 'refused', text: came.why }
        nestedMenu()
      })
  },
}
function nestedMenu() {
  flushSync(() => root.render(<TooltipProvider><Root open><Trigger>Menu</Trigger><Content onEscapeKeyDown={keepOptionMenu}>
    <MenuGroups menu={menu} alone={menu.count === 1} rows={nestedRows} />
  </Content></Root></TooltipProvider>))
}
nestedMenu()
key('[data-nested]', 'ArrowRight')
const trash = '[aria-label="Delete Example 6"]'
click(trash)
key('form button', 'Escape')
await new Promise(requestAnimationFrame)
assert.ok(document.activeElement === get('[data-option="session-6"]'))
assert.equal(sent, 0)
pointer(trash, 'pointerdown')
pointer(trash, 'pointerup')
pointerClick(trash)
await new Promise(requestAnimationFrame)
assert.ok(get('form [role=alert]').textContent?.includes(confirm))
assert.ok(document.activeElement === get('form button'))
assert.equal(sent, 0)
click('form button[aria-describedby]')
await result
assert.equal(sent, 1)
assert.equal(get('[data-slot=dropdown-menu-sub-content] [data-why]')?.textContent, why)
root.unmount()
