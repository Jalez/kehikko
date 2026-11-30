import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'

import { BranchMark } from '../src/canvas/Branch.tsx'
import { VersionPicker } from '../src/canvas/Versions.tsx'
import { TooltipProvider } from '../src/components/ui/tooltip.tsx'
import type { Source } from '../src/shared/source.ts'

/**
 * The version and the branch sit side by side in a container's header, and a
 * folded header is one dense row. Layout cannot be measured here, so this holds
 * the classes that keep them apart: both are flex items that can shrink
 * (`min-w-*`, a shrink factor, a truncating label) and neither is squared to
 * eighteen pixels by the dense rule. Measured in a browser at 380, 280 and 200
 * pixels, folded and unfolded, they do not overlap.
 */
const source: Source = { dir: '/x', registered: true, branch: 'fix-x', upstream: 'origin/main', behind: 0, ahead: 0, dirty: false }
const version = (pinned: string | null) =>
  renderToStaticMarkup(
    <TooltipProvider>
      <VersionPicker module="kehikot.notes" name="Notes" kehikko={null} pinned={pinned} current="1.2.3" protocol={null} onPicked={() => {}} />
    </TooltipProvider>,
  )
const branch = (s: Source) => renderToStaticMarkup(<TooltipProvider><BranchMark source={s} /></TooltipProvider>)

describe('the version and the branch in a header', () => {
  for (const [name, html] of [
    ['latest version', version(null)],
    ['pinned version', version('v1.2.3')],
    ['quiet branch', branch({ ...source, branch: 'main' })],
    ['marked branch', branch(source)],
  ] as const) {
    test(`${name}: shrinks to a floor, with a truncating label and a cap, clipping what is left rather than spilling it over its neighbour`, () => {
      expect(html).not.toMatch(/^<[^>]*\sclass="[^"]*\bshrink-0\b/)
      expect(html).toMatch(/shrink-\[\d+\]/)
      expect(html).toMatch(/max-w-\[\d+ch\] min-w-\[\d+ch\]/)
      expect(html).toContain('overflow-hidden')
      expect(html).toMatch(/min-w-0 truncate/)
      })
  }

  test('the branch gives way before the version, and both before the name', () => {
    expect(branch(source)).toContain('shrink-[1000]')
    expect(version('v1.2.3')).toContain('shrink-[400]')
  })

  /* A flex line whose unfrozen items' factors add up to less than one shrinks by only that share of
     what is missing (CSS Flexbox, "resolve the flexible lengths"). With the chips at their floors the
     name is the only one left: at 0.05 it kept 95% of what did not fit and was clipped with no
     ellipsis, the version and branch pushed out of sight after it. `dev/header-fit.drive.mjs` measures it. */
  test('the name alone can take all that is missing: no shrink factor under one on the header’s left', () => {
    const header = readFileSync(new URL('../src/canvas/ContainerHeader.tsx', import.meta.url), 'utf8')
    const names = [...header.matchAll(/data-testid="header-name"[^>]*className="([^"]*)"/g)].map((one) => one[1]!.split(/\s+/))
    expect(names.length).toBe(2)
    for (const classes of names) {
      expect(classes).toContain('shrink')
      expect(classes).toContain('min-w-0')
      expect(classes).toContain('truncate')
    }
    for (const file of ['ContainerHeader', 'Versions', 'Branch', 'Standing']) {
      const source = readFileSync(new URL(`../src/canvas/${file}.tsx`, import.meta.url), 'utf8')
      const factors = [...source.matchAll(/\bshrink-\[([\d.]+)\]/g)].map((one) => Number(one[1]))
      expect(factors.filter((one) => one < 1)).toEqual([])
    }
  })

  test('the version is marked as a chip, which the folded header does not square to eighteen pixels', () => {
    expect(version(null)).toContain('data-chip=""')
    const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
    expect(css).toContain(".container-grip[data-dense='true'] button:not([data-chip])")
  })
})
