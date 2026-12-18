/** `features/kehikko.feature`: one space, one kehikko. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { AT_EVERY_DEPTH, type Kehikot } from '../harness/world.ts'
import { atEach } from './places.ts'

export const kehikkoSteps = defineSteps<Kehikot>((define) => {
  atEach(define, 'I choose "Review" for <space>', AT_EVERY_DEPTH, (w, { path }) => w.person.useKehikko(path, 'Review'))
  atEach(define, '<space> uses "Review"', AT_EVERY_DEPTH, async (w, { path }) => {
    expect(await w.person.kehikkoOf(path)).toBe('Review')
  })
  define('Billing still uses its own kehikko', async (w) => {
    expect(await w.person.kehikkoOf(['billing'])).toBe('Billing')
  })

  define('a request from anywhere but my page asks for "Review" in Billing', async (w) => {
    const project = (await w.person.project()).id
    const key = (await w.person.kehikot()).find((one) => one.name === 'Review')!.key
    w.kept.set('asked', await w.stranger.post('/host/space-kehikot', { project, space: 'billing', kehikko: key }))
  })
  define('it is refused', (w) => {
    expect((w.kept.get('asked') as { status: number }).status).toBe(403)
  })

  atEach(define, 'the module Alpha is set up in <space> to show only red', AT_EVERY_DEPTH, async (w, { path }) => {
    await w.host.addModule('kehikot.alpha', 'Alpha')
    await w.person.setUpContainer(path, 'kehikot.alpha', { colour: 'red' })
  })
  atEach(define, 'Alpha in <space> still shows only red', AT_EVERY_DEPTH, async (w, { path }) => {
    expect(await w.person.containerSetUp(path, 'kehikot.alpha')).toEqual({ colour: 'red' })
  })
  define('Alpha in Billing was never set up', async (w) => {
    expect(await w.person.containerSetUp(['billing'], 'kehikot.alpha')).toBeNull()
  })
})
