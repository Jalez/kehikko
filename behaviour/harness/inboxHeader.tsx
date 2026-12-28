/** Isolated DOM for the Inbox scenario so browser globals never reach the host. */
import assert from 'node:assert/strict'
import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { countLook } from '../../src/host/inboxBar.ts'

GlobalRegistrator.register()
const { createRoot } = await import('react-dom/client')
const { flushSync } = await import('react-dom')
const { InboxCount } = await import('../../src/canvas/InboxCount.tsx')
const host = document.body.appendChild(document.createElement('div'))
const root = createRoot(host)
const delivery = [
  { id: 1, open: true, summary: 'Which suite?', said: 'Delivered', state: 'Seen' },
  { id: 3, open: true, unavailable: true, summary: 'Which file?', said: 'Held', state: 'Offline' },
  { id: 2, open: false, summary: 'Earlier', said: 'Delivered', state: 'Answered' },
]
globalThis.fetch = Object.assign(async (url: RequestInfo | URL) => {
  const first = new URL(String(url), 'http://localhost').searchParams.get('project') === '1'
  return Response.json({ ok: true, count: first ? 3 : 0, messages: [], delivery: first ? delivery : [] })
}, globalThis.fetch)

let focused = false
function draw(project: number, personal: number, placedHere: boolean) {
  flushSync(() => root.render(<InboxCount view={{
    look: countLook(personal, true, 'Next'), module: null, placedHere, onFocusInbox: () => { focused = true },
    open: false, onOpenChange() {}, offer: null, items: [], colour: true, onColour() {},
    messages: { project, nameOf: id => id },
  }} />))
  const button = host.querySelector<HTMLButtonElement>('button[aria-label="Agent messages"]')
  assert(button)
  assert.equal(host.textContent, 'Agent messages' + (personal || ''))
  assert.equal(host.querySelector('[data-inbox-number]')?.textContent ?? '', String(personal || ''))
  assert.equal(host.querySelectorAll('[data-attention]').length, personal ? 1 : 0)
  return button
}
async function shows(words: string) {
  for (let i = 0; i < 100; i++) {
    if (document.querySelector('[role=dialog]')?.textContent?.includes(words)) return
    await Bun.sleep(10)
  }
  throw new Error('Missing ' + words + ' in ' + document.body.textContent)
}
draw(1, 0, true).click()
await shows('Waiting for agents (1)')
await shows('Which suite?DeliveredSeen')
await shows('Recipient unavailable (1)Which file?HeldOffline')
draw(1, 1, false)
await shows('Waiting for agents (1)')
const next = draw(2, 1, true)
assert(!document.body.textContent?.includes('Which suite?'))
next.click()
await shows('No agent messages in this project.')
assert(!focused)
host.querySelector<HTMLButtonElement>('[data-inbox-count]')!.click()
assert(focused)
root.unmount()
