/** `features/header-signal.feature`: seeing that another conversation here is working. */
import { expect } from 'bun:test'
import { headerItemsSchema } from 'kehikot-module-protocol'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { Fold } from '../../src/host/headerOffer.ts'
import { layoutAt, type Header } from '../harness/header.ts'
import { atEach } from './places.ts'

const CONVERSATIONS = [
  { kind: 'switch', id: 'conversation', label: 'Conversation: Fix the login', icon: 'list', options: [{ id: 'a', label: 'Fix the login' }, { id: 'b', label: 'Write the connector' }], value: 'a' },
  { kind: 'run', id: 'told', label: 'What this conversation was told', icon: 'scroll-text' },
]
const SIGNAL = { kind: 'run', id: 'working-elsewhere', label: 'Show “Write the connector”, working', icon: 'activity', signal: { words: '1 other working', short: '1' }, pinned: true }

/* The widths the features say; `200` is said by the outline and by the scenario with no signal. */
const WIDTHS = [
  { width: '600', px: 600, fold: 0 as Fold },
  { width: '380', px: 380, fold: 0 as Fold },
  { width: '280', px: 280, fold: 0 as Fold },
  { width: '200', px: 200, fold: 0 as Fold },
  { width: '200, folded', px: 200, fold: 1 as Fold },
]

export const headerSignalSteps = defineSteps<Header>((define) => {
  define('an agent module whose other conversation in this space is working', (w) => {
    w.items = headerItemsSchema.parse([...CONVERSATIONS, SIGNAL])
  })
  atEach(define, 'its container is <width> px wide', WIDTHS, (w, { px, fold }) => {
    w.layout = layoutAt(w.items, px, fold)
  })
  define('the header row says {string} with its icon, and a press there is the module’s', (w, says) => {
    const shown = w.layout!.signalForm === 'words' ? w.layout!.signal?.signal?.words : w.layout!.signal?.signal?.short
    expect(shown).toBe(String(says))
    expect(w.layout!.signal?.icon).toBe('activity')
    expect(w.placesOf('working-elsewhere')).toEqual(['row'])
  })
  define('it is drawn once: not also a pinned button nor a row of a menu', (w) => {
    expect(w.layout!.pinned.map((one) => one.id)).not.toContain('working-elsewhere')
  })
  define('the name is still in the row, after it', (w) => {
    const row = w.layout!.row
    expect(row).toContain('name')
    expect(row.indexOf('signal')).toBeGreaterThanOrEqual(0)
    expect(row.indexOf('signal')).toBeLessThan(row.indexOf('name'))
  })

  define('an agent module whose other conversations here have all finished', (w) => {
    w.items = headerItemsSchema.parse(CONVERSATIONS)
  })
  define('the header row has no signal', (w) => {
    expect(w.layout!.signal).toBeNull()
    expect(w.layout!.row).not.toContain('signal')
  })
})
