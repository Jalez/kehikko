/** `features/screens.feature` (the screens tier: the page in a real browser, on bee and in CI only). */
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { Screens } from '../harness/page.ts'
import { AT_EVERY_DEPTH } from '../harness/world.ts'
import { atEach } from './places.ts'

/* Root uses a kehikko chosen for it, so every example names the kehikko it expects. */
const PLACES = AT_EVERY_DEPTH.map((place) => ({ ...place, kehikko: place.depth ? place.name : 'Overview' }))

export const screensSteps = defineSteps<Screens>((define) => {
  define('Root uses the kehikko "Overview"', async (w) => {
    await w.person.newKehikko('Overview')
    await w.person.useKehikko([], 'Overview')
  })
  define('I am looking at Billing', async (w) => {
    await w.lookingAt(['billing'])
    await w.openPage()
    await w.bar.saysSpace('Billing')
  })
  atEach(define, 'I go to <space> with the space picker', PLACES, (w, { path, name }) => w.picker.go(path, name))
  atEach(define, 'the bar says I am in <space>', PLACES, (w, { space }) => w.bar.saysSpace(space))
  atEach(define, 'the kehikko shown is <kehikko>', PLACES, (w, { kehikko }) => w.bar.saysKehikko(kehikko))
})
