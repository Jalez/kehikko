import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'

import { SkeletonList } from '../src/components/ui/skeleton.tsx'

const CSS = readFileSync(join(import.meta.dir, '..', 'src/skeleton.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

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

describe('a list being read (components/ui/skeleton.tsx)', () => {
  test('one status, its words for a screen reader, the rows decorative', () => {
    const html = renderToStaticMarkup(<SkeletonList label="Reading the modules…" rows={3} />)
    expect(html.match(/role="status"/g)?.length).toBe(1)
    expect(html).toContain('<span class="sr-only">Reading the modules…</span>')
    expect(html.match(/data-skeleton="true"/g)?.length).toBe(3 * 4)
    expect(html.match(/<div aria-hidden="true" class="flex items-center/g)?.length).toBe(3)
  })

  test('lines of prose for notes, the last one short', () => {
    const html = renderToStaticMarkup(<SkeletonList label="Reading the release notes…" shape="lines" rows={4} />)
    expect(html.match(/data-skeleton="true"/g)?.length).toBe(4)
    expect(html).toContain('data-skeleton-list="lines"')
    expect(html.lastIndexOf('w-2/5')).toBeGreaterThan(html.lastIndexOf('w-3/4'))
  })
})

describe('src/skeleton.css', () => {
  test('nothing animates but transform and opacity', () => {
    const frames = keyframes(CSS)
    expect([...frames.keys()].sort()).toEqual(['skeleton-sheen', 'switch-bar-in', 'switch-bar-run'])
    for (const [name, properties] of frames) {
      for (const property of properties) expect(`${name}: ${property}`).toMatch(/: (transform|opacity)$/)
    }
  })

  test('reduced motion stills the sheen and the bar', () => {
    const still = CSS.slice(CSS.indexOf('@media (prefers-reduced-motion: reduce)'))
    expect(still).toContain('.skeleton::after { animation: none !important')
    expect(still).toMatch(/\.switch-bar,\s*\.switch-bar::before \{ animation: none !important; \}/)
  })
})
