import { describe, expect, test } from 'bun:test'

import { shortAge, shortLabel, shortRoom, trackerKind } from '../src/shared/trackerStrip.ts'

/*
 * The bar's tracker control, short (`src/shared/trackerStrip.ts`): the mark of the project's forge and "5 m ago",
 * with no "trackers read" words — the whole sentence stays its accessible name and tooltip (`TrackerReading.tsx`).
 */

describe('the mark', () => {
  test('GitHub’s when every read source is on GitHub, GitLab’s when on GitLab', () => {
    expect(trackerKind([{ tracker: 'github' }, { tracker: 'github' }])).toBe('github')
    expect(trackerKind([{ tracker: 'gitlab' }])).toBe('gitlab')
  })
  test('a neutral one for a mix, or none; a source turned off does not count', () => {
    expect(trackerKind([{ tracker: 'github' }, { tracker: 'gitlab' }])).toBe('mixed')
    expect(trackerKind([])).toBe('mixed')
    expect(trackerKind([{ tracker: 'github' }, { tracker: 'gitlab', off: true }])).toBe('github')
  })
})

describe('drawn in the bar', () => {
  test('GitLab’s mark and "5 m ago" in sight; the whole sentence is its name', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { createElement } = await import('react')
    const { TooltipProvider } = await import('../src/components/ui/tooltip.tsx')
    const { TrackerReading } = await import('../src/canvas/TrackerReading.tsx')
    const at = new Date(Date.now() - 5 * 60_000).toISOString()
    const tracker = { at, fullAt: at, refreshing: false, sources: [{ tracker: 'gitlab', host: 'gitlab.com', repo: 'acme/app', default: true, listed: true, at, error: null }] }
    const html = renderToStaticMarkup(createElement(TooltipProvider, null, createElement(TrackerReading, { tracker: tracker as never, onRefresh: () => {} })))
    expect(html).toContain('data-tracker-mark="gitlab"')
    expect(html).toMatch(/data-tracker-short[^>]*>5 m ago</)
    expect(html).toContain('aria-label="trackers read 5 min ago"')
    expect(html).not.toMatch(/>trackers read/)
  })
})

describe('the words', () => {
  const is = { refreshing: false, broken: false, empty: false, failed: 0, age: null as string | null, since: false, sources: 2 }
  test('the age alone, in minutes as "m"', () => {
    expect(shortLabel({ ...is, age: '5 min ago' })).toBe('5 m ago')
    expect(shortLabel({ ...is, age: '2 h ago' })).toBe('2 h ago')
    expect(shortLabel({ ...is, age: 'just now' })).toBe('just now')
    expect(shortAge('12 min ago')).toBe('12 m ago')
    expect(shortLabel({ ...is, age: '5 min ago' })).not.toContain('tracker')
  })
  test('other states in a word or two', () => {
    expect(shortLabel({ ...is, refreshing: true, age: '5 min ago' })).toBe('reading…')
    expect(shortLabel({ ...is, failed: 1, age: '5 min ago' })).toBe('not read')
    expect(shortLabel({ ...is, empty: true, sources: 0 })).toBe('add')
    expect(shortLabel({ ...is, broken: true })).toBe('will not read')
    expect(shortLabel({ ...is, since: true })).toBe('not read whole')
    expect(shortLabel({ ...is })).toBe('not read yet')
    expect(shortLabel({ ...is, sources: 0 })).toBe('none')
  })
})

/* gh#846: a read starts and ends on its own, and the control must not change width when it does, or the Inbox beside
   it moves (it moved 32 pixels as the space picker opened, "add" becoming "reading…"). */
describe('a read moves nothing on the bar', () => {
  const is = { refreshing: false, broken: false, empty: false, failed: 0, age: null as string | null, since: false, sources: 2 }
  test('the room kept is the same while reading and after, and holds both words', () => {
    for (const state of [{ ...is, empty: true, sources: 0 }, { ...is, age: '5 min ago' }, { ...is, since: true }, { ...is, broken: true }, { ...is, failed: 1 }, is]) {
      const reading = shortRoom({ ...state, refreshing: true })
      expect(reading).toEqual(shortRoom(state))
      expect(reading).toContain('reading…')
      expect(reading).toContain(shortLabel(state))
    }
  })
  test('drawn: the words in sight, and both kept, hidden from sight and from a screen reader', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { createElement } = await import('react')
    const { TooltipProvider } = await import('../src/components/ui/tooltip.tsx')
    const { TrackerReading } = await import('../src/canvas/TrackerReading.tsx')
    const draw = (refreshing: boolean) => {
      const tracker = { at: null, fullAt: null, refreshing, sources: [], listing: { sources: [], broken: null } }
      return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(TrackerReading, { tracker: tracker as never, onRefresh: () => {} })))
    }
    const room = (html: string) => [...html.matchAll(/<span[^>]*data-tracker-room[^>]*>([^<]*)</g)].map((one) => one[1])
    const idle = draw(false)
    const reading = draw(true)
    expect(idle).toMatch(/data-tracker-short[^>]*>add</)
    expect(reading).toMatch(/data-tracker-short[^>]*>reading…</)
    expect(room(idle)).toEqual(['add', 'reading…'])
    expect(room(reading)).toEqual(room(idle))
    expect(idle).toMatch(/<span aria-hidden="true" class="invisible[^"]*"[^>]*data-tracker-room/)
  })
})

