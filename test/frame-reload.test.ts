import { describe, expect, test } from 'bun:test'

import { programsUnder, type Proc } from '../server/base/processTable.ts'
import { headersDesk } from '../server/page/headers.ts'
import type { FrameOrder } from '../server/page/wake.ts'
import { FrameUses } from '../src/host/frameUse.ts'
import { spareSays } from '../src/host/unsaved.ts'
import type { PageSays } from '../src/shared/pageSpare.ts'
import {
  byOf,
  frameFactsIn,
  frameRefusal,
  markSaid,
  moduleRefusal,
  PACE,
  paceRefusal,
  reasonIn,
  reloadable,
  RULE_DEFAULTS,
  type FrameFacts,
  type PastReload,
  type ReloadFacts,
} from '../src/shared/frameReload.ts'

/*
 * The rules of an agent's reload (`src/shared/frameReload.ts`): when a module's page is never given a
 * new document, and what the person is told to press instead. Each refusal is tried alone, on facts
 * that are otherwise a yes, so a rule that stopped counting shows as a yes.
 */

const untouched: FrameFacts = { framed: true, focused: false, used: false, greeted: true, large: false, running: false }

describe('the frame', () => {
  test('a page nobody has been in since it loaded, and one that never answered the host, lose nothing', () => {
    expect(frameRefusal('A', untouched)).toBeNull()
    expect(frameRefusal('A', { ...untouched, greeted: false })).toBeNull()
    /* Never answered: it is under the host's cover, so being in it once typed nothing. */
    expect(frameRefusal('A', { ...untouched, used: true, greeted: false })).toBeNull()
  })

  test('each thing that may be lost refuses, and all but the missing page say what the person presses', () => {
    const refusals: [keyof FrameFacts, boolean, string][] = [
      ['framed', false, 'no page loaded'],
      ['focused', true, 'may be typing'],
      ['used', true, 'has used A’s page since it loaded'],
      ['large', true, 'shown large or full screen'],
      ['running', true, 'is running something'],
    ]
    for (const [key, value, words] of refusals) {
      const said = frameRefusal('A', { ...untouched, [key]: value })
      expect(said, key).toContain(words)
      if (key !== 'framed') expect(said, key).toContain('press Reload page in A’s Container menu')
    }
    /* Typing and running are refused whether or not the page answered. */
    for (const key of ['focused', 'large', 'running'] as const) expect(frameRefusal('A', { ...untouched, greeted: false, [key]: true }), key).not.toBeNull()
  })

  test('a page’s answer is read whole or not at all: a fact left out is not a no', () => {
    expect(frameFactsIn({ ...untouched, more: 1 })).toEqual(untouched)
    for (const key of Object.keys(untouched)) {
      const { [key as keyof FrameFacts]: _left, ...rest } = untouched
      expect(frameFactsIn(rest), key).toBeNull()
      expect(frameFactsIn({ ...untouched, [key]: 'false' }), key).toBeNull()
    }
    expect(frameFactsIn(null)).toBeNull()
  })
})

const allowed: ReloadFacts = {
  name: 'A',
  own: false,
  unknownCaller: false,
  runsAgents: false,
  rule: 'yes',
  pinned: false,
  answers: true,
  busy: false,
  restarting: false,
  arranging: false,
  holds: false,
  programs: [],
  working: null,
}

describe('the module', () => {
  test('one that says nothing, runs nothing and has nothing working is left to its page to judge', () => {
    expect(moduleRefusal(allowed)).toBeNull()
    /* An unplaced, unknown caller may reload what runs no agents: it cannot be in there. */
    expect(moduleRefusal({ ...allowed, unknownCaller: true })).toBeNull()
    expect(moduleRefusal({ ...allowed, runsAgents: true })).toBeNull()
  })

  test('each refuses alone, with its own words', () => {
    const refusals: [Partial<ReloadFacts>, string][] = [
      [{ own: true }, 'This conversation runs in A'],
      [{ unknownCaller: true, runsAgents: true }, 'cannot tell whether this conversation runs in A'],
      [{ rule: 'never' }, 'does not let agents reload A'],
      /* There is nobody to ask yet, so a rule to ask is a no. */
      [{ rule: 'ask' }, 'does not let agents reload A'],
      [{ pinned: true }, 'pinned version'],
      [{ restarting: true }, 'about to restart'],
      [{ busy: true }, 'being started, restarted or updated'],
      [{ answers: false }, 'does not answer'],
      [{ arranging: true }, 'arranging this kehikko'],
      [{ holds: true }, 'holds live sessions'],
      [{ programs: ['zsh'] }, 'is running zsh'],
      [{ programs: null }, 'cannot tell whether A is running anything'],
      [{ working: 'Compiling the thesis' }, 'is working (“Compiling the thesis”)'],
    ]
    for (const [over, words] of refusals) expect(moduleRefusal({ ...allowed, ...over }), words).toContain(words)
  })

  test('a shell is never ended: declared or not, and whatever the person’s rule is', () => {
    expect(RULE_DEFAULTS).toEqual({ reload: 'yes', restart: 'ask' })
    for (const shell of [{ holds: true, programs: [] }, { holds: false, programs: ['zsh', 'vim'] }, { holds: false, programs: null }]) {
      expect(moduleRefusal({ ...allowed, ...shell, rule: 'yes' })).toContain('press Reload page')
    }
    expect(moduleRefusal({ ...allowed, programs: ['a', 'b', 'b', 'c', 'd', 'e'] })).toContain('a, b, c, d and 1 more')
  })

  test('the conversation’s own module is the first word, before any rule', () => {
    expect(moduleRefusal({ ...allowed, own: true, rule: 'never', answers: false, holds: true })).toContain('This conversation runs in A')
  })
})

describe('the pace', () => {
  const NOW = 10_000_000
  const past = (ago: number, done = true, module = 'a'): PastReload => ({ module, at: NOW - ago, done })
  const soon = (list: PastReload[], module = 'a') => paceRefusal('A', module, list, NOW)

  test('once a minute for a module, over every agent; another module is not held by it', () => {
    expect(soon([])).toBeNull()
    expect(soon([past(PACE.everyMs - 1)])).toContain('less than a minute ago')
    expect(soon([past(PACE.everyMs - 1)], 'b')).toBeNull()
    expect(soon([past(PACE.everyMs)])).toBeNull()
  })

  test('three in ten minutes, and the sentence says when again', () => {
    const three = [past(PACE.everyMs), past(PACE.everyMs * 3), past(PACE.withinMs - 120_000)]
    expect(soon(three.slice(0, 2))).toBeNull()
    expect(soon(three)).toContain('3 times in ten minutes; agents may again in 2 minutes')
    expect(soon([past(PACE.everyMs), past(PACE.everyMs * 3), past(PACE.withinMs)])).toBeNull()
  })

  test('two that did not bring the page back wait for the person', () => {
    const failed = [past(PACE.withinMs, false), past(PACE.withinMs + 1, false)]
    expect(soon(failed)).toContain('2 reloads of A by agents did not bring its page back')
    expect(soon(failed.slice(1))).toBeNull()
    expect(soon([past(PACE.withinMs, false), past(PACE.withinMs + 1, true)])).toBeNull()
    expect(soon([past(PACE.failuresWithinMs, false), past(PACE.withinMs, false)])).toBeNull()
  })

  test('ten in an hour over every module: a loop that walks the kehikko is one loop', () => {
    const ten = Array.from({ length: PACE.mostOfAll }, (_, n) => past(PACE.withinMs + n * 60_000, true, `m${n}`))
    expect(soon(ten)).toContain('reloaded 10 pages in an hour')
    expect(soon(ten.slice(1))).toBeNull()
  })
})

describe('what is said', () => {
  test('a reason is one line of text of some length, or none', () => {
    expect(reasonIn('  the list\n is\tstuck  ')).toBe('the list is stuck')
    expect(reasonIn('too few')).toBeNull()
    expect(reasonIn('eight ch')).toBe('eight ch')
    expect(reasonIn('x'.repeat(200))).toHaveLength(200)
    expect(reasonIn('x'.repeat(201))).toBeNull()
    expect(reasonIn(12345678)).toBeNull()
    expect(reasonIn(`a${'\n'.repeat(900)}long one`)).toBeNull()
  })

  test('who: the module a conversation runs in and its place, or an agent', () => {
    expect(byOf('Alpha', 'Wide · methods')).toBe('Alpha (Wide · methods)')
    expect(byOf('Alpha', null)).toBe('Alpha')
    expect(byOf(null, 'Wide')).toBe('an agent')
    expect(markSaid({ by: 'an agent', reason: 'the list is stuck' })).toBe('reloaded by an agent: “the list is stuck”')
  })

  test('the person’s own Reload page: not on a pinned version, and not where there is no page', () => {
    expect(reloadable({ pinned: false, framed: true })).toEqual({ ok: true })
    expect(reloadable({ pinned: true, framed: true })).toMatchObject({ ok: false, why: expect.stringContaining('pinned') })
    expect(reloadable({ pinned: false, framed: false })).toMatchObject({ ok: false, why: expect.stringContaining('not running') })
  })
})

describe('what a page knows of its frames', () => {
  test('used and answered are of a document: a new one has neither', () => {
    const uses = new FrameUses()
    expect(uses.of('a')).toEqual({ framed: false, used: false, greeted: false })
    /* Said of a frame that is not there: nothing. */
    uses.used('a')
    uses.greeted('a')
    expect(uses.of('a').framed).toBe(false)
    uses.fresh('a', false)
    expect(uses.of('a')).toEqual({ framed: true, used: false, greeted: false })
    uses.greeted('a')
    uses.used('a')
    uses.fresh('b', false)
    expect(uses.of('a')).toEqual({ framed: true, used: true, greeted: true })
    expect(uses.of('b').used).toBe(false)
    uses.fresh('a', false)
    expect(uses.of('a')).toEqual({ framed: true, used: false, greeted: false })
    uses.gone('a')
    expect(uses.of('a').framed).toBe(false)
  })

  test('a page that reloads itself under the keyboard is used from its first moment', () => {
    const uses = new FrameUses()
    uses.fresh('a', true)
    expect(uses.of('a').used).toBe(true)
  })

  test('the next answer is a new document’s: the old one’s last word is not it', async () => {
    const uses = new FrameUses()
    uses.fresh('a', false)
    let came: boolean | null = null
    const next = uses.nextAnswer('a', 500).then((is) => (came = is))
    uses.greeted('a')
    await Bun.sleep(5)
    expect(came).toBeNull()
    uses.fresh('a', false)
    uses.greeted('b')
    await Bun.sleep(5)
    expect(came).toBeNull()
    uses.greeted('a')
    expect(await next).toBe(true)
    expect(await uses.nextAnswer('a', 20)).toBe(false)
  })
})

describe('the programs a module runs', () => {
  const proc = (pid: number, ppid: number, pgid: number, name: string): Proc => ({ pid, ppid, pgid, name })
  /* In no order, as a table may be: a grandchild before its parent. */
  const table = [proc(30, 20, 30, 'vim'), proc(20, 10, 20, 'zsh'), proc(10, 1, 10, 'bun'), proc(40, 1, 10, 'helper'), proc(50, 1, 50, 'other')]

  test('everything under its process, however deep, and what is in the group it leads', () => {
    expect(programsUnder(table, 10, false)!.map((one) => one.name)).toEqual(['vim', 'zsh'])
    expect(programsUnder(table, 10, true)!.map((one) => one.name)).toEqual(['vim', 'zsh', 'helper'])
    expect(programsUnder(table, 50, true)).toEqual([])
  })

  test('a process that is not in the table is not known to run nothing', () => {
    expect(programsUnder(table, 99, true)).toBeNull()
  })
})

describe('whether a page may be loaded again for an update', () => {
  test('how long since the person was in it counts from when they left it', () => {
    let now = 0
    const uses = new FrameUses(() => now)
    uses.fresh('a', false)
    expect(uses.sinceMs('a')).toBeNull()
    uses.entered('a')
    now = 60_000
    uses.left()
    now = 70_000
    expect(uses.sinceMs('a')).toBe(10_000)
    /* Into another page: the first was in use until then. */
    uses.fresh('b', false)
    uses.entered('a')
    now = 80_000
    uses.entered('b')
    now = 85_000
    expect(uses.sinceMs('a')).toBe(5_000)
    uses.fresh('a', false)
    expect(uses.sinceMs('a')).toBeNull()
  })

  test('the person who goes into it while it is being asked is not reloaded over', async () => {
    const facts = { ...untouched, sinceMs: null as number | null, away: false }
    const ask = async () => {
      facts.focused = true
      return false
    }
    expect(await spareSays(() => facts, ask)).toBe('in-use')
  })

  test('every window that listens is asked, and one that says nothing has it in use', async () => {
    const says = new Map<string, PageSays>([['p1', 'spare'], ['p2', 'spare']])
    const asked: FrameOrder[] = []
    const desk = headersDesk({
      hears: (page) => page !== 'gone',
      send: () => false,
      sendFrame: (order) => {
        asked.push(order)
        const said = says.get(order.page)
        if (!said) return false
        queueMicrotask(() => {
          const body = JSON.stringify({ page: order.page, id: order.id, ok: true, why: '', says: said })
          const url = new URL('http://host/host/pressed')
          void desk.route(new Request(url, { method: 'POST', body }), url)
        })
        return true
      },
    })
    expect(await desk.pageSays('kehikot.a')).toBe('in-use')
    for (const [page, kehikko] of [['p1', 1], ['p2', 2], ['gone', 3]] as const) desk.held.posted(page, kehikko, 1, {}, undefined, undefined, undefined)
    expect(await desk.pageSays('kehikot.a')).toBe('spare')
    expect(asked.map((one) => [one.page, one.kehikko, one.module, one.do])).toEqual([['p1', 1, 'kehikot.a', 'spare'], ['p2', 2, 'kehikot.a', 'spare']])
    says.set('p2', 'unsaved')
    expect(await desk.pageSays('kehikot.a')).toBe('unsaved')
    says.delete('p2')
    expect(await desk.pageSays('kehikot.a')).toBe('in-use')
  })
})
