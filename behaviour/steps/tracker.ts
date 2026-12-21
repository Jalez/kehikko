import * as evidence from './trackerEvidence.ts'
import { Review } from './trackerReview.ts'
import * as history from './mergeHistory.ts'
/** `features/tracker.feature`: my issues stay current without using up my GitHub limit. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { ISSUE, MIN, START, type Tracked } from '../harness/tracked.ts'

export const trackerSteps = defineSteps<Tracked>((define) => {
  const changes = new WeakMap<Tracked, evidence.Evidence>()
  const rows = new WeakMap<Tracked, ReturnType<typeof evidence.replies>>()
  define('a reviewed change with passing checks', (w) => {
    const change = new evidence.Evidence()
    changes.set(w, change)
    change.passing()
  })
  define('its target moves and the same source conflicts', (w) => changes.get(w)!.move())
  define('the new target and conflict are visible alongside the run', (w) => changes.get(w)!.conflict())
  define('while approval is pending the branch comparison can still rule out conflicts', evidence.awaiting)
  define('canceled, incomplete and older runs cannot prove success', evidence.runs)
  define('a complete green rollup can include skipped and neutral jobs alongside a pass', evidence.rollup)
  define('a partial reading forgets the earlier verdict', (w) => changes.get(w)!.partial())
  define('a reviewer and replies in both trackers', (w) => { rows.set(w, evidence.replies()) })
  define('the latest reply by another person and my own activity are separate', (w) => evidence.activity(rows.get(w)!))
  define('a short page cannot prove I never reviewed', evidence.incomplete)
  define('only complete reviewer lists within the limit can establish who still needs to review', evidence.rosters)
  const reviews = new WeakMap<Tracked, Review>()
  define('a review request on a change outside my spaces', (w) => { reviews.set(w, new Review(w)) })
  define('I adopt it three levels deep without a conversation', (w) => reviews.get(w)!.adopt())
  define('after a refresh I can open the review or go to that exact space', (w) => reviews.get(w)!.refresh())
  define('after I review only ordinary activity remains', (w) => reviews.get(w)!.finish())
  define('a merge report in a fresh clone reads its origin', history.origin)
  define('a report with GitHub, GitLab and an owner pattern', history.configure)
  define('neither read nor refresh permission alone can spend my limit', history.grants)
  define('future and oversized intervals are refused before discovery', history.limits)
  define('I ask for sixty days spanning the autumn clock change', history.pages)
  define('both trackers return only changes merged inside the interval across pages', history.boundaries)
  define('an owner pattern and every unverifiable page report incomplete history', history.incomplete)
  define('broken source discovery cannot look like empty history', history.discovery)

  define('a project whose GitHub issues were read', async (w) => {
    await w.read()
    expect(w.stateOf(ISSUE)).toBe('open')
    w.spent()
  })

  define('the app restarts and reads again, with nothing new on GitHub', async (w) => {
    await w.restart()
    await w.read()
  })
  define('none of my limit is spent', (w) => expect(w.spent()).toEqual([]))
  define('somebody closes an issue and the app reads again', async (w) => {
    w.close(ISSUE)
    await w.read()
  })
  define('the issue shows as closed', (w) => expect(w.stateOf(ISSUE)).toBe('closed'))
  define('that one issue is all that was asked for', (w) => {
    const asked = w.spent()
    expect(asked).toHaveLength(1)
    expect(asked[0]!.match(/n\d+: /g)).toEqual([`n${ISSUE}: `])
  })

  define('its part of the limit is used, an issue is closed, and the app would read three times', async (w) => {
    w.room = { ok: false, until: START + 120 * MIN, why: 'Kehikot’s share of your GitHub GraphQL limit is used' }
    w.close(ISSUE)
    for (let n = 0; n < 3; n += 1) await w.read()
  })
  define('nothing is spent', (w) => expect(w.spent()).toEqual([]))
  define('no source is called failed, and the Trackers menu says why it waits', async (w) => {
    const listing = await w.listing()
    expect(listing.sources.map((one) => one.error)).toEqual([null])
    expect(listing.paused).toContain('is used')
  })
  define('the log says it once', (w) => expect(w.waits()).toHaveLength(1))
  define('the limit starts again', async (w) => {
    w.room = { ok: true }
    await w.read()
  })
  define('the issue shows as closed, and the menu says nothing', async (w) => {
    expect(w.stateOf(ISSUE)).toBe('closed')
    expect((await w.listing()).paused).toBeNull()
  })
})
