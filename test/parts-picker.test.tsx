import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'

import { Parts, countOf } from '../src/canvas/Parts.tsx'
import { TooltipProvider } from '../src/components/ui/tooltip.tsx'
import type { Part } from '../src/shared/parts.ts'

/**
 * The control in the bar, as it stands before anybody opens it.
 *
 * What is asserted is the closed state, on purpose: the failure this control
 * can have is a focus nobody can see, and what a person sees without pressing
 * anything is the trigger.
 */

const parts: Part[] = [
  { id: 'the-posting-seam', heading: 'The posting seam', refs: ['gh#1', 'gh#3'], steps: 0 },
  { id: 'the-agent-seam', heading: 'The agent seam', refs: ['gh#4'], steps: 2 },
  { id: 'what-the-page-shows', heading: 'What the page shows', refs: [], steps: 0 },
]

function draw(list: readonly Part[], picked: readonly string[]): string {
  return renderToStaticMarkup(
    <TooltipProvider>
      <Parts parts={list} picked={picked} onPick={() => {}} />
    </TooltipProvider>,
  )
}

/** The control as an epic with no parts draws it, once its list can be edited. */
function undivided(picked: readonly string[] = []): string {
  return renderToStaticMarkup(
    <TooltipProvider>
      <Parts parts={[]} picked={picked} onPick={() => {}} epic="thesis" onEdit={async () => true} />
    </TooltipProvider>,
  )
}

describe('the parts control', () => {
  test('with no epic open there is nothing to divide, and nothing is drawn', () => {
    expect(draw([], [])).toBe('')
    expect(draw([], ['the-posting-seam'])).toBe('')
  })

  test('an epic with no parts is NOT nothing: the entry is there, quiet, the size of the picker, and says so', () => {
    const html = undivided()
    expect(html).toContain('no parts')
    expect(html).toContain('it has none yet')
    expect(html).toContain('data-parts="0"')
    /* The same control the picker is, not a second one: a menu. */
    expect(html).toContain('aria-haspopup="menu"')
    expect(html).toContain('h-6 max-w-56 min-w-7 shrink gap-1 px-1.5 text-xs')
    /* Quiet: it is not a focus, and must not look like one. */
    expect(html).not.toContain('data-narrowed')
    expect(html).not.toContain('clear the focus')
  })

  test('but not while the epics are still being read: "no parts" would be said about every epic', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <Parts parts={[]} picked={[]} onPick={() => {}} epic="thesis" />
      </TooltipProvider>,
    )
    expect(html).toBe('')
  })

  test('and still says a picked part is gone, when the last part was removed while picked', () => {
    const html = undivided(['a-part-that-was-removed'])
    expect(html).toContain('data-gone="1"')
    expect(html).toContain('a picked part is gone')
  })

  test('nowhere does it name a module', () => {
    for (const html of [undivided(), draw(parts, []), draw(parts, ['the-agent-seam'])]) {
      expect(html).not.toMatch(/journeys|paper/i)
    }
  })

  test('nothing picked says all parts, quietly, and offers no clear button', () => {
    const html = draw(parts, [])
    expect(html).toContain('all parts')
    expect(html).toContain('all of them are shown')
    expect(html).not.toContain('data-narrowed')
    expect(html).not.toContain('clear the focus')
  })

  test('one part picked puts its name in the bar, filled, with a way out beside it', () => {
    const html = draw(parts, ['the-agent-seam'])
    expect(html).toContain('data-narrowed')
    expect(html).toContain('The agent seam')
    expect(html).toContain('focused on 1 of 3 parts of this epic')
    expect(html).toContain('clear the focus and show the whole epic')
    expect(html).not.toContain('all parts')
  })

  test('several picked says how many of how many', () => {
    const html = draw(parts, ['the-agent-seam', 'what-the-page-shows'])
    expect(html).toContain('2 of 3 parts')
    expect(html).toContain('focused on 2 of 3 parts of this epic')
  })

  test('a stored pick that names no part is not a focus', () => {
    const html = draw(parts, ['a-part-that-was-renamed'])
    expect(html).toContain('all parts')
    expect(html).not.toContain('data-narrowed')
  })

  test('and the bar says the part is gone, with one press to forget it', () => {
    const html = draw(parts, ['a-part-that-was-removed'])
    expect(html).toContain('data-gone="1"')
    expect(html).toContain('a picked part is gone')
    /* Nothing of the kind when every stored pick is a part, or none is stored. */
    expect(draw(parts, [])).not.toContain('data-gone')
    expect(draw(parts, ['the-agent-seam'])).not.toContain('data-gone')
  })

  test('one part gone and one still here: still narrowed to the one, and still said', () => {
    const html = draw(parts, ['the-agent-seam', 'a-part-that-was-removed'])
    expect(html).toContain('data-narrowed')
    expect(html).toContain('focused on 1 of 3 parts of this epic')
    expect(html).toContain('data-gone="1"')
  })

  test('a row says what the part holds, files of the paper among it, and never a zero', () => {
    expect(countOf(parts[0]!)).toBe('2 refs')
    expect(countOf(parts[1]!)).toBe('2 steps · 1 ref')
    expect(countOf(parts[2]!)).toBe('')
    /* A part of a paper may hold nothing but files; it must not read as empty. */
    expect(countOf({ id: 'design', heading: 'Design', refs: [], steps: 0, files: ['chapters/design.tex'] })).toBe('1 file')
    expect(
      countOf({ id: 'design', heading: 'Design', refs: ['gh#1'], steps: 3, files: ['chapters/a.tex', 'chapters/b.tex'] }),
    ).toBe('3 steps · 1 ref · 2 files')
    expect(countOf({ id: 'design', heading: 'Design', refs: [], steps: 0, files: [] })).toBe('')
    /* A document any module holds for the part is a file of it, wherever it is kept. */
    expect(countOf({ id: 'design', heading: 'Design', refs: [], steps: 0, documents: ['docs/design.md', 'src/a.ts'] })).toBe('2 files')
  })
})
