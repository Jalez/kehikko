/** `features/primary.feature`: each kehikko has its own primary agent (the quick tier, wired as the host wires it). */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { ALPHA, BETA, type TwoKehikot } from '../harness/primary.ts'

export const primarySteps = defineSteps<TwoKehikot>((define) => {
  define('a project with the kehikot Build and Review, each with the agents Alpha and Beta on it', (w) => {
    w.kehikko('Build')
    w.kehikko('Review')
  })
  define('Alpha is Build’s primary agent, and Beta is Review’s', (w) => {
    w.choose('Build', ALPHA)
    w.choose('Review', BETA)
  })
  define('Alpha is Build’s primary agent, and Review has none', (w) => w.choose('Build', ALPHA))
  define('the space Auth uses Review, and Billing uses Build', (w) => {
    w.spaces.remember(w.project, 'auth', w.key('Review'))
    w.spaces.remember(w.project, 'billing', w.key('Build'))
  })

  define('a start I press on Build goes to Alpha, and one on Review to Beta', (w) => {
    expect(w.pressStart('Build')).toBe('Alpha')
    expect(w.pressStart('Review')).toBe('Beta')
  })
  define('work started in Auth › Login goes to Beta, and in Billing › Invoices to Alpha', (w) => {
    expect(w.startIn(['auth', 'login'])).toBe('Beta')
    expect(w.startIn(['billing', 'invoices'])).toBe('Alpha')
  })
  define('a module tells every session in Auth some news', (w) => {
    const told = w.messages.tell(w.project, { module: 'kehikot.tracker', name: 'Tracker' }, { epic: 'auth', space: ['auth'] }, 'A pull request in Auth was merged.')
    expect(told.ok).toBe(true)
  })
  define('on Build only Alpha’s session is handed it, and on Review only Beta’s', (w) => {
    const handed = (module: string, kehikko: string) => w.messages.unread(w.project, w.reader(module, kehikko)).length > 0
    expect({ alphaOnBuild: handed(ALPHA, 'Build'), betaOnBuild: handed(BETA, 'Build'), alphaOnReview: handed(ALPHA, 'Review'), betaOnReview: handed(BETA, 'Review') }).toEqual({
      alphaOnBuild: true,
      betaOnBuild: false,
      alphaOnReview: false,
      betaOnReview: true,
    })
  })

  define('a start I press on Review asks me which agent, Alpha or Beta', (w) => {
    expect(w.pressStart('Review')).toBe('asked: Alpha, Beta')
  })
  define('so does work started in Auth', (w) => {
    expect(w.startIn(['auth'])).toBe('asked: Alpha, Beta')
  })
  define('a start on Build still goes to Alpha', (w) => {
    expect(w.pressStart('Build')).toBe('Alpha')
  })

  define('no space has a kehikko of its own yet, and my page has Review open', (w) => {
    w.shown = [w.kehikot.get('Review')!.id]
  })
  define('work started in Auth goes to Beta, Review’s primary, not to the project’s first kehikko’s', (w) => {
    expect(w.startIn(['auth'])).toBe('Beta')
  })

  define('no space has a kehikko of its own yet', () => {})
  define('I adopt an item into Auth while I am on Review', (w) => {
    w.kept.set('placed', w.adoptOn(['auth'], 'Review'))
  })
  define('its conversations are placed on Review, not on the project’s first kehikko', (w) => {
    expect(w.kept.get('placed')).toBe('Review')
  })
  define('Auth uses Build, and I adopt another while on Review', (w) => {
    w.spaces.remember(w.project, 'auth', w.key('Build'))
    w.kept.set('placed', w.adoptOn(['auth'], 'Review'))
  })
  define('they are placed on Build, the kehikko Auth shows', (w) => {
    expect(w.kept.get('placed')).toBe('Build')
  })
})
