/** `features/shown.feature`: a shown page proves the person showed it. */
import { expect } from 'bun:test'
import { MESSAGE, PROTOCOL, SHOWN_ITEM } from 'kehikot-module-protocol'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { ALPHA, type Showing } from '../harness/shown.ts'

export const shownSteps = defineSteps<Showing>((define) => {
  define('Alpha’s page is open, hidden', (w) => w.open())
  define('I show Alpha’s container', (w) => w.conversation!.sendVisible(true))
  define('Alpha’s page is told it is shown, with a pass', async (w) => {
    expect(typeof (await w.lastShown()).pass).toBe('string')
  })
  define('the host vouches for that pass as mine, for showing Alpha', async (w) => {
    expect(await w.vouch((await w.lastShown()).pass)).toEqual({ person: true, module: ALPHA, item: SHOWN_ITEM })
  })
  define('only once', async (w) => {
    expect(await w.vouch((await w.lastShown()).pass)).toEqual({ person: false })
  })
  define('I hide it', (w) => w.conversation!.sendVisible(false))
  define('Alpha’s page is told it is hidden, with no pass', (w) => {
    const last = w.told.filter((one) => one.type === MESSAGE.VISIBLE).at(-1)
    expect(last).toEqual({ type: MESSAGE.VISIBLE, protocol: PROTOCOL, visible: false })
  })
})
