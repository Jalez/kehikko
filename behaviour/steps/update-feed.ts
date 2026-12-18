/** `features/update-feed.feature`: module updates read only from a feed Kehikot signed. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { FeedWorld } from '../harness/updateFeed.ts'

export const updateFeedSteps = defineSteps<FeedWorld>((define) => {
  define('the update feed says Sample {word} {string}, signed with Kehikot\'s key', (w, version, line) => {
    const signed = w.payload(String(version), String(line))
    w.serve(signed, w.kehikot.sign(signed))
  })
  define('the update feed says Sample {word} {string}, unsigned', (w, version, line) => {
    w.serve(w.payload(String(version), String(line)), null)
  })
  define('the update feed says Sample {word} {string}, signed with another key that names Kehikot\'s', (w, version, line) => {
    const signed = w.payload(String(version), String(line))
    w.serve(signed, w.impostor().sign(signed))
  })
  define('Kehikot\'s public key is still the placeholder', (w) => w.placeholder())

  define('I check for updates', (w) => w.check())

  define('the Updates menu shows {string} under Sample {word}', (w, line, version) => {
    expect(w.linesUnder(String(version))).toEqual([String(line)])
  })
  define('the Updates menu shows nothing from the feed under Sample {word}', (w, version) => {
    expect(w.linesUnder(String(version))).toBeNull()
  })
  define('the log says the feed was not used, because {string}', (w, why) => {
    expect(w.said).toContain(`the update feed at https://feed.example.test/updates.json was not used: ${String(why)}`)
  })
  define('the feed was not asked for, and the log says it is off because the key is still the placeholder', (w) => {
    expect(w.asked).toBe(0)
    expect(w.said.some((line) => line.startsWith('the update feed is off: UPDATE_FEED_PUBLIC_KEY is still the placeholder'))).toBe(true)
  })
})
