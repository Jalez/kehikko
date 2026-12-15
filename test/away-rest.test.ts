import { describe, expect, test } from 'bun:test'
import { AWAY_MS, restWhileAway, type Presence, type RestTimers } from '../src/host/awayRest.ts'

/** A presence a test sets, and timers it runs by hand. */
function rig(away = false) {
  let changed: (() => void) | null = null
  let isAway = away
  const presence: Presence = {
    away: () => isAway,
    listen(on) {
      changed = on
      return () => (changed = null)
    },
  }
  const due: { run: () => void; ms: number }[] = []
  const timers: RestTimers = {
    set: (run, ms) => {
      const one = { run, ms }
      due.push(one)
      return one
    },
    clear: (handle) => {
      const at = due.indexOf(handle as (typeof due)[number])
      if (at >= 0) due.splice(at, 1)
    },
  }
  const said: string[] = []
  const stop = restWhileAway(() => said.push('rest'), () => said.push('wake'), presence, timers)
  return {
    said,
    due,
    stop,
    set(now: boolean) {
      isAway = now
      changed?.()
    },
    elapse() {
      for (const one of due.splice(0)) one.run()
    },
    listening: () => changed !== null,
  }
}

describe('a page nobody looks at lets go of its stream', () => {
  test('away for AWAY_MS rests once; back wakes at once', () => {
    const r = rig()
    r.set(true)
    expect(r.due.map((one) => one.ms)).toEqual([AWAY_MS])
    r.set(true)
    expect(r.due).toHaveLength(1)
    r.elapse()
    expect(r.said).toEqual(['rest'])
    r.set(true)
    expect(r.due).toHaveLength(0)
    r.set(false)
    expect(r.said).toEqual(['rest', 'wake'])
  })

  test('a glance away and back costs nothing', () => {
    const r = rig()
    r.set(true)
    r.set(false)
    expect(r.due).toHaveLength(0)
    r.elapse()
    expect(r.said).toEqual([])
  })

  test('a page already away when it starts rests after AWAY_MS', () => {
    const r = rig(true)
    expect(r.due).toHaveLength(1)
    r.elapse()
    expect(r.said).toEqual(['rest'])
  })

  test('a timer that fires after the page came back does not rest it', () => {
    const r = rig()
    r.set(true)
    const [late] = r.due
    r.set(false)
    late!.run()
    expect(r.said).toEqual([])
  })

  test('stopping stops listening and drops the timer', () => {
    const r = rig()
    r.set(true)
    r.stop()
    expect(r.listening()).toBe(false)
    expect(r.due).toHaveLength(0)
  })

  test('with no presence to read, it never rests', () => {
    let said = 0
    const stop = restWhileAway(() => (said += 1), () => (said += 1), null)
    stop()
    expect(said).toBe(0)
  })
})
