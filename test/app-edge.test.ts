import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'

import { BORDERS } from '../src/shared/appearance.ts'

/*
 * The app footer's top edge follows Settings › Appearance as the containers' outlines do (`.app-edge` in
 * `src/index.css`): the theme's `--border` for its colour, and the border choice for its style. The person: "you added
 * a border to the footer of the app that doesnt seem to obey the appearance settings". The browser check, every choice
 * in both themes against a container's computed outline, is `dev/visual/kehikko-reel.shots.mjs`.
 */

const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
const footer = readFileSync(new URL('../src/canvas/KehikkoReel.tsx', import.meta.url), 'utf8')

/** The declarations of every rule whose selector names `html[data-container-border='<choice>']` and `<target>`. */
function styled(choice: string, target: string): string[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selector]) => selector!.split(',').some((one) => one.includes(`[data-container-border='${choice}']`) && one.includes(target)))
    .map(([, , body]) => body!.trim())
}

test('the edge is one pixel of the theme’s border colour, and the footer draws no border of its own', () => {
  expect(css).toMatch(/\.app-edge\s*\{\s*border-top:\s*1px solid var\(--border\);\s*\}/)
  expect(footer).toContain('className="app-edge ')
  /* No one-off rule beside it: no `border-t`, no colour class, no inline style on the footer. */
  const tag = /<footer[^>]*>/.exec(footer)![0]
  expect(tag).not.toMatch(/\bborder-|style=/)
  /* The header bar draws no rule at all (`Bar.tsx`, "It carries no rule under it"), so it has none to get wrong. */
  const bar = /<header[^>]*data-testid="bar"[^>]*>/.exec(readFileSync(new URL('../src/canvas/Bar.tsx', import.meta.url), 'utf8'))![0]
  expect(bar).not.toMatch(/\bborder\b|\bborder-/)
})

test('every border choice that restyles a container restyles the edge the same way', () => {
  for (const choice of BORDERS) {
    const frame = styled(choice, '.container-frame').filter((body) => !body.includes('border-radius'))
    const edge = styled(choice, '.app-edge')
    expect([choice, edge]).toEqual([choice, frame])
  }
  /* None, dotted and dashed each say something; solid and rounded leave the solid line. */
  expect(styled('none', '.app-edge')).toEqual(['border-color: transparent;'])
  expect(styled('dotted', '.app-edge')).toEqual(['border-style: dotted;'])
  expect(styled('dashed', '.app-edge')).toEqual(['border-style: dashed;'])
})
