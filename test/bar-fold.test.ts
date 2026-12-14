import { expect, test } from 'bun:test'

import { BAR_WIDTHS, barFoldFor, barMoreLabel } from '../src/host/barFold.ts'

/*
 * The window bar's one rule for what stays in its row (`src/host/barFold.ts`, gh#847): the host's own
 * controls fold into "⋯" first, then the place controls; the Inbox is never among them. The browser
 * tests hold the drawn bar to it at 400, 320, 280 and 200 pixels (`header-not-clipped`).
 */
test('the bar keeps everything in its row only where it fits, and folds the host’s controls first', () => {
  expect(barFoldFor(1280)).toBe('row')
  expect(barFoldFor(BAR_WIDTHS.host)).toBe('row')
  expect(barFoldFor(BAR_WIDTHS.host - 1)).toBe('host')
  expect(barFoldFor(BAR_WIDTHS.place)).toBe('host')
  for (const width of [400, 320, 280, 200, 0]) expect(barFoldFor(width)).toBe('place')
})

test('the "⋯" says what it holds, and never the Inbox', () => {
  expect(barMoreLabel('host')).toContain('Settings')
  expect(barMoreLabel('place')).toContain('pinned places')
  for (const fold of ['host', 'place'] as const) expect(barMoreLabel(fold).toLowerCase()).not.toContain('inbox')
})
