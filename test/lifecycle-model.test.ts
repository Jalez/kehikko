import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { check, describe as said, explore, type Finding } from './lifecycle/model.ts'
import { REFUSALS } from './lifecycle/refusals.ts'

/*
 * The lifecycle model (`test/lifecycle/model.ts`) walked to the end: every state a module
 * can reach by what happens to it and by what a person presses, each held to the rules in `Finding`.
 * A state where the page shows a problem and nothing offered gets the person out cannot be merged.
 */

const ROOT = join(import.meta.dir, '..')

/** One line per finding, so a failure reads as a list. */
function line(one: Finding): string {
  switch (one.rule) {
    case 'no-action':
      return `no-action      ${one.state}`
    case 'refused':
      return `refused        ${one.state} :: ${one.press} — ${one.why.slice(0, 140)}`
    case 'dead-end':
      return `dead-end       ${one.state} :: ${one.press} -> ${one.to}`
    case 'silent-superseded':
      return `silent-old     ${one.state}`
    case 'false-updated':
      return `false-updated  ${one.state}`
  }
}

describe('the lifecycle model', () => {
  test('reaches no state where the person is stuck', async () => {
    const states = await explore()
    const findings = await check(states)
    const lines = [...new Set(findings.map(line))].sort()
    if (lines.length) console.log(`${states.size} states, ${lines.length} findings:\n${lines.join('\n')}`)
    expect(lines).toEqual([])
  }, 120_000)

  test('reaches the states it is about', async () => {
    const states = [...(await explore()).values()].map(said)
    /* The Terminal case: kept, updated while running, then a host restart — inherited, from .previous. */
    expect(states.some((one) => one.includes('keep=true') && one.includes('proc=previous/inherited/old'))).toBe(true)
    expect(states.some((one) => one.includes('stranger'))).toBe(true)
    expect(states.some((one) => one.includes('proc=elsewhere'))).toBe(true)
    expect(states.some((one) => one.includes('stopped'))).toBe(true)
    expect(states.some((one) => one.includes('asleep'))).toBe(true)
    expect(states.some((one) => one.includes('crashed'))).toBe(true)
  }, 120_000)
})

/*
 * The binding: every refusal sentence in the guards is a `REFUSALS` entry, so the model knows the
 * way out of it. A line in one of these files that refuses — a `why:` it answers with, or a sentence
 * handed to the helpers that build one — must hold one entry's fragment.
 */
const GUARDS = [
  'server/modules/anyway.ts',
  'server/modules/restartModule.ts',
  'server/modules/stopModule.ts',
  'server/modules/takeover.ts',
  'server/modules/portTaken.ts',
  'server/supervisor/restarts.ts',
]

/** The refusing lines of a file: a sentence given as `why`, or to the helpers that make one. */
export function refusingLines(source: string): string[] {
  const out: string[] = []
  for (const raw of source.split('\n')) {
    const text = raw.trim()
    if (text.startsWith('*') || text.startsWith('//') || text.startsWith('/*')) continue
    const refuses = /\bwhy:\s*[`'"]|\bunshown\(id,\s*[`'"]|\bunproven\([`'"]|\bnothing\([`'"]|\brefuse\([`'"]|\bdetail:\s*[`'"]|STARTED_OUTSIDE\s*=\s*'/.test(text)
    if (refuses) out.push(text)
  }
  return out
}

/** The literal parts of a line's sentence, `${…}` taken out, whitespace flattened. */
function literal(text: string): string {
  return text.replace(/\$\{[^}]*\}/g, ' ').replace(/\s+/g, ' ')
}

describe('every refusal names its way out', () => {
  for (const file of GUARDS) {
    test(file, () => {
      const source = readFileSync(join(ROOT, file), 'utf8')
      const mine = REFUSALS.filter((one) => one.file === file)
      const unmatched = refusingLines(source).filter((text) => {
        const flat = literal(text)
        /* A line that only passes a sentence on (`why: came.why`) refuses nothing of its own. */
        if (!/[`'"][^`'"]*[A-Za-z]{3}[^`'"]*[`'"]/.test(flat)) return false
        return !mine.some((one) => flat.includes(one.match) || text.includes(one.match))
      })
      if (unmatched.length) {
        console.log(
          `${file} refuses with a sentence the lifecycle model does not know. Add it to REFUSALS in test/lifecycle/refusals.ts with the action that gets the person out of it:\n${unmatched.join('\n')}`,
        )
      }
      expect(unmatched).toEqual([])
    })
  }

  test('every entry is still a sentence its file says', () => {
    const gone = REFUSALS.filter((one) => !readFileSync(join(ROOT, one.file), 'utf8').replace(/\s+/g, ' ').includes(one.match))
    expect(gone.map((one) => `${one.file}: ${one.match}`)).toEqual([])
  })

  test('every way out is something the person can do', () => {
    const presses = new Set(['row:retry', 'row:anyway', 'row:update', 'notice:start', 'notice:restart', 'list:start', 'list:stop', 'menu:restart-module'])
    for (const one of REFUSALS) {
      if (typeof one.out === 'object' && 'press' in one.out) {
        expect(one.out.press.length).toBeGreaterThan(0)
        for (const p of one.out.press) expect(presses.has(p)).toBe(true)
      }
    }
  })
})
