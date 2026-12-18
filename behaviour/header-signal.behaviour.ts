import { expect } from 'bun:test'
import { headerItemsSchema, type HeaderItem } from 'kehikot-module-protocol'

import { layoutOf, modeFor, pinsFor, placesOf, roomFor, signalFormFor, type Fold, type HeaderLayout } from '../src/host/headerOffer.ts'
import { and, feature, given, then, when, type World } from './dsl.ts'

/**
 * A module's signal (protocol 2.197.0) is drawn where the header decides what goes where (`layoutOf`), the
 * rule the container's header is drawn from at every width and fold. No host or page is needed to say
 * where it is; the drawing is `canvas/PinnedRun.tsx` (with `form`).
 */
class Header implements World {
  items: HeaderItem[] = []
  layout: HeaderLayout | null = null
  problems(): string[] {
    return []
  }
  async end(): Promise<void> {}
  /** Where an item is: `row`, or the trigger whose menu holds it; every place it is drawn. */
  placesOf(id: string): string[] {
    return placesOf(this.layout!)
      .filter((one) => one.key === `item:${id}`)
      .map((one) => one.place)
  }
}

const CONVERSATIONS = [
  { kind: 'switch', id: 'conversation', label: 'Conversation: Fix the login', icon: 'list', options: [{ id: 'a', label: 'Fix the login' }, { id: 'b', label: 'Write the connector' }], value: 'a' },
  { kind: 'run', id: 'told', label: 'What this conversation was told', icon: 'scroll-text' },
]
const SIGNAL = { kind: 'run', id: 'working-elsewhere', label: 'Show “Write the connector”, working', icon: 'activity', signal: { words: '1 other working', short: '1' }, pinned: true }

const WIDTHS = [
  { width: '600', px: 600, fold: 0 as Fold, says: '1 other working' },
  { width: '380', px: 380, fold: 0 as Fold, says: '1' },
  { width: '280', px: 280, fold: 0 as Fold, says: '1' },
  { width: '200', px: 200, fold: 0 as Fold, says: '1' },
  { width: '200, folded', px: 200, fold: 1 as Fold, says: '1' },
]

/** The layout `Container` works out: the rest of the header at the width the signal leaves it. */
const layoutAt = (items: HeaderItem[], px: number, fold: Fold) => {
  const room = roomFor(px, items)
  return layoutOf({ items, frame: ['fold', 'settings', 'remove'] }, modeFor(room), pinsFor(room), fold, signalFormFor(px))
}

feature(
  'Seeing that another conversation here is working',
  {
    file: import.meta.path,
    about: [
      'An agent module tells me in its header when another conversation in this space is working, however narrow its container is, and one press takes me to it.',
    ],
    world: async () => new Header(),
  },
  ({ outline, scenario }) => {
    outline('The signal is in the header row at every width, and the name stays', { covers: ['UC-MOD-2'] }, WIDTHS, ({ px, fold, says }) => [
      given<Header>('an agent module whose other conversation in this space is working', (w) => {
        w.items = headerItemsSchema.parse([...CONVERSATIONS, SIGNAL])
      }),
      when<Header>('its container is <width> px wide', (w) => {
        w.layout = layoutAt(w.items, px, fold)
      }),
      then<Header>('the header row says "<says>" with its icon, and a press there is the module’s', (w) => {
        const shown = w.layout!.signalForm === 'words' ? w.layout!.signal?.signal?.words : w.layout!.signal?.signal?.short
        expect(shown).toBe(says)
        expect(w.layout!.signal?.icon).toBe('activity')
        expect(w.placesOf('working-elsewhere')).toEqual(['row'])
      }),
      and<Header>('it is drawn once: not also a pinned button nor a row of a menu', (w) => {
        expect(w.layout!.pinned.map((one) => one.id)).not.toContain('working-elsewhere')
      }),
      and<Header>('the name is still in the row, after it', (w) => {
        const row = w.layout!.row
        expect(row).toContain('name')
        expect(row.indexOf('signal')).toBeGreaterThanOrEqual(0)
        expect(row.indexOf('signal')).toBeLessThan(row.indexOf('name'))
      }),
    ])

    scenario('When no other conversation is working the signal is gone and the row closes up', { covers: ['UC-MOD-2'] }, [
      given<Header>('an agent module whose other conversations here have all finished', (w) => {
        w.items = headerItemsSchema.parse(CONVERSATIONS)
      }),
      when<Header>('its container is 200 px wide', (w) => {
        w.layout = layoutAt(w.items, 200, 0)
      }),
      then<Header>('the header row has no signal', (w) => {
        expect(w.layout!.signal).toBeNull()
        expect(w.layout!.row).not.toContain('signal')
      }),
    ])
  },
)
