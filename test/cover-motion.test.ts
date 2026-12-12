import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { COVER_LEAVE_MS, COVER_MOTIONS, motionOf } from '../src/host/coverMotion.ts'

const ROOT = join(import.meta.dir, '..')
const CSS = readFileSync(join(ROOT, 'src/waiting.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** Each `@keyframes` name to the properties its frames set. */
function keyframes(css: string): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>()
  for (const match of css.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)) {
    const properties = new Set<string>()
    for (const frame of match[2]!.matchAll(/\{([^{}]*)\}/g)) {
      for (const declaration of frame[1]!.split(';')) {
        const property = declaration.split(':')[0]!.trim()
        if (property) properties.add(property)
      }
    }
    found.set(match[1]!, properties)
  }
  return found
}

describe('the motion a module waits with (host/coverMotion.ts)', () => {
  const official = (JSON.parse(readFileSync(join(ROOT, 'modules.json'), 'utf8')) as { modules?: { id: string; icon?: string }[] }).modules ?? []

  test('the same module always moves the same way, its tempo and offset within the cycle', () => {
    for (const one of official) {
      const first = motionOf(one.id, one.icon)
      expect(motionOf(one.id, one.icon)).toEqual(first)
      expect(COVER_MOTIONS).toContain(first.motion)
      expect(first.seconds).toBeGreaterThanOrEqual(2.4)
      expect(first.seconds).toBeLessThanOrEqual(3.2)
      expect(first.offset).toBeGreaterThanOrEqual(0)
      expect(first.offset).toBeLessThan(first.seconds)
    }
  })

  test('the modules this host lists between them use every motion', () => {
    expect(official.length).toBeGreaterThan(COVER_MOTIONS.length)
    expect(new Set(official.map((one) => motionOf(one.id, one.icon).motion))).toEqual(new Set(COVER_MOTIONS))
  })

  test('the icon is part of the pick: a module with no icon yet still gets a motion', () => {
    expect(COVER_MOTIONS).toContain(motionOf('kehikot.example', null).motion)
  })
})

describe('src/waiting.css', () => {
  const frames = keyframes(CSS)

  test('every motion is drawn, and only those', () => {
    const drawn = new Set([...CSS.matchAll(/data-cover-motion='([\w-]+)'/g)].map((match) => match[1]))
    expect(drawn).toEqual(new Set(COVER_MOTIONS))
  })

  test('nothing animates but transform and opacity: the compositor alone, no layout or paint', () => {
    expect(frames.size).toBeGreaterThan(0)
    for (const [name, properties] of frames) {
      for (const property of properties) expect(`${name}: ${property}`).toMatch(/: (transform|opacity)$/)
    }
  })

  test('reduced motion stills the icon and the hand-over', () => {
    const still = CSS.slice(CSS.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(still.length).toBeGreaterThan(0)
    for (const selector of ['.cover-motion *', '.cover-leaving']) {
      expect(still).toContain(selector)
    }
    expect(still).toMatch(/animation: none !important/)
  })

  test('the hand-over lasts what the page is told it lasts', () => {
    expect(CSS).toContain(`.cover-leaving { animation: cover-leave ${COVER_LEAVE_MS}ms`)
  })
})
