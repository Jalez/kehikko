/** `features/performance.feature`: recording performance, and an idle app staying quiet. */
import { expect } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { until } from 'kehikot-module-protocol/testing'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { Kehikot } from '../harness/world.ts'

const recorded = (w: Kehikot) => w.kept.get('recorded') as { state: string; dir: string; summary: string }
/** One section of the summary: its heading's line up to the next heading. */
const section = (summary: string, heading: string) => {
  const from = summary.indexOf(`${heading}\n`)
  expect(from, `the summary has no "${heading}"`).toBeGreaterThanOrEqual(0)
  const rest = summary.slice(from + heading.length + 1)
  const next = rest.search(/^#/m)
  return (next < 0 ? rest : rest.slice(0, next)).trim()
}

export const performanceSteps = defineSteps<Kehikot>((define) => {
  /* A fresh host with its project, no page and no agent: what is left after the app has been put aside. */
  define('the app is open, and nobody uses it', async (w) => {
    // The setup read comes from the page, so its traffic row is filed before the response.
    expect((await w.person.projects()).length).toBe(1)
    // The seeded project gets a delayed first scan on startup. Record once that work has settled.
    await until(async () => (await w.person.startupSteps()).includes('first objective reconciliation done'), {
      within: 20_000,
      what: 'the first objective reconciliation for the project',
    })
  })
  define('I record performance for {int} seconds', async (w, seconds) => {
    w.kept.set('recorded', await w.person.recordPerformance(Number(seconds)))
  })
  define("the recording is saved in Kehikot's logs folder, with its summary", (w) => {
    const { state, dir, summary } = recorded(w)
    expect(state).toBe('saved')
    expect(dir.startsWith(join(w.host.root, 'logs'))).toBe(true)
    expect(existsSync(dir)).toBe(true)
    expect(summary).toStartWith('# Kehikot performance recording')
  })
  define('the summary names no file contents, issue titles, message text or names of spaces', (w) => {
    expect(recorded(w).summary).toContain('No file contents, issue titles, message text or names of spaces are in this recording.')
  })
  define('the summary shows no stall of the host', (w) => {
    expect(recorded(w).summary).toContain('## Stalls over 100 ms (0)')
  })
  define('the summary shows that nobody asked the host anything, and no module called it', (w) => {
    const { summary } = recorded(w)
    expect(section(summary, '### By route')).toBe('None in the window.')
    expect(section(summary, '### Module → host')).toBe('None in the window.')
  })
  define('the summary shows that the host made no outside calls', (w) => {
    expect(section(recorded(w).summary, '### Outside this computer (trackers, git)')).toBe('None in the window.')
  })
})
