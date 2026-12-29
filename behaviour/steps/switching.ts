import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'
import { storageKey, itemKey } from '../../src/host/footerSections.ts'
import type { Screens } from '../harness/page.ts'

export const switchingSteps = defineSteps<Screens>((define) => {
  define('I prefer reduced motion', async (w) => {
    await w.pilot.order('reduceMotion')
  })
  define('I have two arrangements sharing Alpha with Beta in the first and Gamma in the second', async (w) => {
    for (const name of ['Alpha', 'Beta', 'Gamma']) await w.host.addModule('kehikot.' + name.toLowerCase(), name)
    await w.person.newKehikko('Review')
    const arrangements = await w.person.kehikot()
    const first = arrangements.find((one) => one.name !== 'Review')!
    const second = arrangements.find((one) => one.name === 'Review')!
    const box = (name: string, x: number) => ({ i: 'kehikot.' + name, x, y: 0, w: 12, h: 20 })
    await w.person.arrange([box('alpha', 0), box('beta', 12)])
    const response = await w.host.fetch('/host/canvases/' + second.id, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', origin: w.host.pageOrigin },
      body: JSON.stringify({ placements: [box('gamma', 0), box('alpha', 12)] }),
    })
    if (!response.ok) throw new Error(await response.text())
    await w.person.useKehikko([], first.name)
    await w.lookingAt([])
    await w.openPage()
    await w.pilot.order('rememberAlpha', { first: first.id, second: second.id })
  })
  define('more kehikkos than fit in my narrow footer', async (w) => {
    for (let i = 1; i <= 12; i++) await w.person.newKehikko('Design review ' + i)
    await w.lookingAt([])
    await w.openPage()
    await w.pilot.order('narrowFooter')
  })
  define('I group the other kehikkos in a Review row and scroll it sideways', async (w) => {
    const items = await w.person.kehikot()
    await w.pilot.order('groupFooter', {
      key: storageKey((await w.person.project()).id),
      keys: items.map(item => [String(item.id), itemKey(item)]),
    })
  })
  for (const [sentence, op] of Object.entries({
    'I drag the inactive name past the middle of its neighbour': 'dragName',
    'the new order survives reload without switching or opening a menu': 'savedNames',
    'I can restore the order with Alt and an arrow': 'restoreNames',
    'each name and its up chevron share one highlight without resizing on hover': 'footerCaret',
    'I start deleting the second arrangement and cancel with Escape': 'cancelDelete',
    'both arrangements remain and focus returns to the second menu button': 'menuReturned',
    'I open Settings for the second arrangement': 'secondSettings',
    'I can rename the second arrangement while the first stays selected': 'secondName',
    'I open Save as layout for the second arrangement': 'saveSecond',
    'the layout takes the second name while the first stays selected': 'secondLayout',
    'I cancel saving and duplicate the second arrangement': 'duplicateSecond',
    'the copy takes the second name and both originals remain': 'secondCopy',
    'the row scrolls without changing my kehikko': 'scrolledRow',
    'I scroll sideways over the section label': 'wheelLabel',
    'the first Review entry opens and the last entry’s menu targets only that entry': 'groupedMenu',
    'I click the second arrangement in the footer': 'clickSecond',
    'Alpha glides across with its page intact and Gamma takes over from Beta': 'glided',
    'I return to the first arrangement and immediately reverse': 'reverseSwitch',
    'only Alpha and Gamma take input and Alpha still has the same page': 'secondSettled',
    'I scroll horizontally towards the second arrangement': 'wheelSecond',
    'Gamma takes over from Beta without moving Alpha through intermediate positions': 'instant',
    'I go to the last kehikko with End': 'endKey',
    'the last kehikko is selected and in view': 'lastVisible',
    'I press Right from the last kehikko': 'rightKey',
    'the first kehikko is selected and in view': 'firstVisible',
  })) define(sentence, async (w) => { await w.pilot.order(op) })
})
