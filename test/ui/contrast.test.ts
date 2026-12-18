import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/*
 * theme-contrast (`docs/ui-rules.md`): every text colour of the theme (`src/index.css`, `:root` and `.dark`)
 * meets WCAG AA (4.5:1) on every surface it is drawn on. The page's text is these tokens at full strength —
 * `lint:text-full-strength` refuses one dimmed by `/NN` or `opacity-*` — so a pair that passes here is a pair
 * that passes in the page, light and dark.
 */

const CSS = readFileSync(join(import.meta.dir, '..', '..', 'src', 'index.css'), 'utf8')

/** The custom properties of the first block opened by `selector`. */
export function tokens(css: string, selector: string): Map<string, string> {
  const at = css.indexOf(`${selector} {`)
  if (at < 0) throw new Error(`src/index.css: no ${selector} block`)
  const body = css.slice(at, css.indexOf('}', at))
  return new Map([...body.matchAll(/--([a-z-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]))
}

/** The relative luminance (WCAG) of `oklch(L C H)`, through linear sRGB, clipped to its gamut. */
export function luminance(colour: string): number {
  const m = /^oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(colour)
  if (!m) throw new Error(`not an oklch() colour: ${colour}`)
  const [L, C, H] = [Number(m[1]), Number(m[2]), (Number(m[3]) * Math.PI) / 180]
  const a = C * Math.cos(H)
  const b = C * Math.sin(H)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const clip = (x: number) => Math.min(1, Math.max(0, x))
  const r = clip(4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s)
  const g = clip(-1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s)
  const bl = clip(-0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s)
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl
}

export const contrast = (one: string, other: string) => {
  const [x, y] = [luminance(one), luminance(other)].sort((p, q) => q - p)
  return (x! + 0.05) / (y! + 0.05)
}

const SURFACES = ['background', 'card', 'popover', 'muted', 'accent', 'secondary']

/** Each text token and the surfaces it is written on. */
const PAIRS: [text: string, on: string[]][] = [
  ['foreground', SURFACES],
  ['muted-foreground', SURFACES],
  ['card-foreground', ['card']],
  ['popover-foreground', ['popover']],
  ['primary-foreground', ['primary']],
  ['secondary-foreground', ['secondary']],
  ['accent-foreground', ['accent']],
  ['destructive', SURFACES],
  ['destructive-foreground', ['destructive']],
  ['success', ['background', 'card', 'popover']],
]

const AA = 4.5

test('every text colour of the theme meets AA on every surface it is drawn on, light and dark', () => {
  const light = tokens(CSS, ':root')
  const dark = new Map([...light, ...tokens(CSS, '.dark')])
  const short: string[] = []
  for (const [theme, set] of [['light', light], ['dark', dark]] as const) {
    for (const [text, on] of PAIRS) {
      for (const surface of on) {
        const ratio = contrast(set.get(text)!, set.get(surface)!)
        if (ratio < AA) short.push(`${theme}: --${text} on --${surface} is ${ratio.toFixed(2)}:1`)
      }
    }
  }
  expect(short).toEqual([])
})

/* A mark, not text (the crown on a primary agent): WCAG's 3:1 for a graphic that says something, on every surface it sits on. */
test('the gold of the crown stands out from every surface it is drawn on, light and dark', () => {
  const light = tokens(CSS, ':root')
  const dark = new Map([...light, ...tokens(CSS, '.dark')])
  const short: string[] = []
  for (const [theme, set] of [['light', light], ['dark', dark]] as const) {
    for (const surface of SURFACES) {
      const ratio = contrast(set.get('gold')!, set.get(surface)!)
      if (ratio < 3) short.push(`${theme}: --gold on --${surface} is ${ratio.toFixed(2)}:1`)
    }
  }
  expect(short).toEqual([])
})

test('the measure is WCAG’s', () => {
  expect(contrast('oklch(1 0 0)', 'oklch(0 0 0)')).toBeCloseTo(21, 1)
  expect(contrast('oklch(0.5 0 0)', 'oklch(1 0 0)')).toBeCloseTo(6, 1)
  expect(luminance('oklch(0 0 0)')).toBe(0)
})
