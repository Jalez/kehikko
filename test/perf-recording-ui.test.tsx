import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'

import { PerfRecording } from '../src/canvas/PerfRecording.tsx'
import { doneShare, leftSaid, PERF_PRIVACY, revealWords } from '../src/host/perfClient.ts'

/** "Record performance" in Settings › About › Diagnostics (`src/canvas/PerfRecording.tsx`). */

describe('Record performance, before the press', () => {
  test('says what it records and what it never records, beside one button', () => {
    const html = renderToStaticMarkup(<PerfRecording />)
    expect(html).toContain('Record performance (2 min)')
    expect(html).toContain('It records no file contents, issue titles, message text or names of spaces.')
    expect(html).toContain('data-perf-press')
    expect(PERF_PRIVACY).toContain('saves it in the logs folder')
  })

  test('sits in Diagnostics, after Copy recent diagnostics', () => {
    /* App › About, with its Diagnostics: `SettingsAbout.tsx`, drawn by `Settings.tsx`. */
    const settings = readFileSync(join(import.meta.dir, '..', 'src', 'canvas', 'SettingsAbout.tsx'), 'utf8')
    const diagnostics = settings.slice(settings.indexOf('function Diagnostics()'))
    expect(diagnostics.indexOf('<PerfRecording />')).toBeGreaterThan(diagnostics.indexOf('Copy recent diagnostics'))
  })
})

describe('its words', () => {
  test('the countdown', () => {
    expect(leftSaid(65_000, 0)).toBe('1:05 left')
    expect(leftSaid(500, 0)).toBe('0:01 left')
    expect(leftSaid(0, 10_000)).toBe('0:00 left')
  })

  test('how far through the window', () => {
    const recording = { state: 'recording' as const, startedAt: '', endsAt: 120_000, ms: 120_000, by: 'the page' }
    expect(doneShare(recording, 60_000)).toBe(50)
    expect(doneShare(recording, 200_000)).toBe(100)
  })

  test('the file browser is named for the system', () => {
    expect(revealWords(true)).toBe('Reveal in Finder')
    expect(revealWords(false)).toBe('Show folder')
  })
})
