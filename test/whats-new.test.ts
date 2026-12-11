import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'

import { forgetWhatsNew, installedModule, positionOf } from '../server/settings/whatsNew.ts'
import { appRange, mergeItems, newsItems, oneEach, releasesSaid, withModule, type InstalledModule, type Position, type WhatsNewAnswer } from '../src/shared/whatsNew.ts'

/*
 * "What's new" as a viewer of release notes: what the dialog lists (Kehikot, then every installed module at its
 * installed release), how rows merge while it is open, and that nothing is kept — the row the news tracking kept in
 * `frame.sqlite` is deleted on start. The dialog itself is `whats-new-dom.test.tsx`.
 */

const at = (release: string | null, commit: string | null = null): Position => ({ release, commit })
const module = (id: string, name: string, position: Position, over: Partial<InstalledModule> = {}): InstalledModule => ({
  id,
  name,
  repo: `Jalez/kehikko-${name.toLowerCase()}`,
  follows: position.release ? 'release' : 'main',
  position,
  works: {},
  ...over,
})

describe('what the dialog lists', () => {
  test('Kehikot first at its running release, then every module by name at its installed release', () => {
    const answer: WhatsNewAnswer = { modules: [module('n', 'Notes', at('v2.0.0')), module('j', 'Journeys', at('v1.6.0'))], updating: [] }
    const items = newsItems({ answer, app: '0.1.43' })
    expect(items.map((one) => [one.id, one.to, one.tags])).toEqual([
      ['kehikot', '0.1.43', ['v0.1.43']],
      ['j', '1.6.0', ['v1.6.0']],
      ['n', '2.0.0', ['v2.0.0']],
    ])
    /* Outside the app there is no Kehikot release: modules alone. */
    expect(newsItems({ answer, app: null }).map((one) => one.id)).toEqual(['j', 'n'])
  })

  test('a module following main has no notes; one still updating is a "Preparing…" row with none', () => {
    const answer: WhatsNewAnswer = { modules: [module('b', 'Board', at(null, 'bbb2222333')), module('a', 'A', at('v1.1.0'))], updating: ['a'] }
    expect(newsItems({ answer, app: null }).map((one) => [one.id, one.follows, one.to, one.tags, one.preparing])).toEqual([
      ['a', 'release', '1.1.0', [], true],
      ['b', 'main', 'bbb2222', [], false],
    ])
  })

  test('a module the host reports twice is one row, at the later position', () => {
    const answer: WhatsNewAnswer = { modules: [module('roadmap.monitor', 'Monitor', at('v0.2.0')), module('kehikot.monitor', 'Monitor', at('v0.3.0'))], updating: [] }
    expect(oneEach(answer.modules).map((one) => [one.id, one.position.release])).toEqual([['kehikot.monitor', 'v0.3.0']])
    expect(newsItems({ answer, app: null }).map((one) => one.id)).toEqual(['kehikot.monitor'])
  })

  test('while open, a "Preparing…" row fills in where it stands, and a row never repeats', () => {
    const before = newsItems({ answer: { modules: [module('a', 'A', at('v1.1.0')), module('b', 'B', at('v1.0.0'))], updating: ['a'] }, app: null })
    const after = newsItems({ answer: { modules: [module('a', 'A', at('v1.1.0')), module('b', 'B', at('v1.0.0'))], updating: [] }, app: null })
    const merged = mergeItems(before, after)
    expect(merged.map((one) => [one.id, one.preparing, one.tags])).toEqual([
      ['a', false, ['v1.1.0']],
      ['b', false, ['v1.0.0']],
    ])
    expect(mergeItems([merged[0]!, merged[0]!], [merged[0]!]).map((one) => one.id)).toEqual(['a'])
  })

  test('one module read again replaces its own row and nothing else', () => {
    const held: WhatsNewAnswer = { modules: [module('a', 'A', at('v1.0.0')), module('b', 'B', at('v1.0.0'))], updating: ['a'] }
    const fresh: WhatsNewAnswer = { modules: [module('a', 'A', at('v1.1.0'))], updating: [] }
    const both = withModule(held, fresh, 'a')
    expect(both.modules.map((one) => [one.id, one.position.release])).toEqual([
      ['a', 'v1.1.0'],
      ['b', 'v1.0.0'],
    ])
    expect(both.updating).toEqual([])
  })

  test('words and the app range the Updates menu reads', () => {
    expect(releasesSaid(0)).toBeNull()
    expect(releasesSaid(1)).toBe('1 release')
    expect(releasesSaid(3)).toBe('3 releases')
    expect(appRange(['v0.1.44', 'v0.1.43', 'v0.1.42', 'v0.1.41'], '0.1.41', '0.1.43')).toEqual(['v0.1.43', 'v0.1.42'])
    expect(appRange(null, '0.1.41', '0.1.43')).toBeNull()
  })
})

describe('the host', () => {
  test('an installed module: its position and which Kehikot its release works with', async () => {
    const one = await installedModule({
      id: 'kehikot.journeys',
      name: 'Journeys',
      release: { follows: 'release', installed: 'v1.6.0', newest: 'v1.6.0', target: null, notes: ['v1.6.0'], needsNewer: null, repo: 'Jalez/kehikko-journeys', error: null },
      commit: 'abc1234',
      works: async (tags) => Object.fromEntries(tags.map((tag) => [tag, { kind: 'from' as const, need: '2.6.0', from: '0.1.39', until: null }])),
    })
    expect(one).toMatchObject({ position: at('v1.6.0'), repo: 'Jalez/kehikko-journeys' })
    expect(one.works['v1.6.0']).toBe('Works with Kehikot 0.1.39 and later')
    expect(positionOf(undefined, 'abc1234')).toEqual(at(null, 'abc1234'))
  })

  test('the row the news tracking kept is deleted on start, and the rest of `settings` is left alone', () => {
    const db = new Database(':memory:')
    db.exec('create table settings (key text primary key, value text not null)')
    db.query("insert into settings (key, value) values ('whats-new', ?)").run(JSON.stringify({ app: '0.1.41', modules: {}, show: false }))
    db.query("insert into settings (key, value) values ('github-share', '{}')").run()
    forgetWhatsNew(db)
    expect(db.query<{ key: string }, []>('select key from settings order by key').all().map((one) => one.key)).toEqual(['github-share'])
    /* Again, and with no table at all: nothing to do, nothing thrown. */
    forgetWhatsNew(db)
    forgetWhatsNew(new Database(':memory:'))
  })
})
