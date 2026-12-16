import { expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

import { allowed } from './allow.mjs'

/*
 * The UI rules that are a pattern in the source (`docs/ui-rules.md`, the `lint:` rules): where the pattern
 * itself is the bug, it is refused before anything is drawn.
 *
 *  - lint:progress-only-in-step-progress: a progress bar is `<Progress>` (`src/components/ui/progress.tsx`),
 *    and a job's progress is `<StepProgress>`: `role="progressbar"` is written nowhere else, and `<Progress>`
 *    is used only where the file is listed in PROGRESS_USERS with what it measures that is not a job.
 *  - lint:no-inner-html: no `dangerouslySetInnerHTML` and no `innerHTML =` in the page: a module's strings
 *    are text, and so is everything else.
 *  - lint:not-colour-alone: an element with no contents in a state's colour (a dot) carries words for
 *    readers (`aria-label`, `title`, `role="img"` with a label), or is `aria-hidden` beside words — which the
 *    DOM rule `not-colour-alone` then checks in every drawn state.
 *  - lint:menu-in-portal: a menu, popover or tooltip is drawn in a portal, over the page, never in the flow of
 *    what opened it (where its box would push what is beside it: `menu-no-layout-shift`). Outside
 *    `src/components/ui/` a floating Radix primitive's root or content is not used — the shared component is,
 *    and there every content of one sits in its `Portal`.
 *  - lint:text-full-strength: text is a theme colour at full strength, which `test/ui/contrast.test.ts` measures
 *    against its surfaces. A colour thinned with `/NN` (`text-muted-foreground/70`) is a colour nobody measured,
 *    and `opacity-NN` fades the words with it: both are refused. What is dimmed because it cannot be pressed
 *    (WCAG does not ask contrast of a disabled control) or has no words (an icon, a skeleton, a dragged row) is
 *    listed in DIMMED, by file, with how many and why.
 *  - lint:no-clip-on-canvas: `overflow: hidden` or `clip` (`overflow-hidden`, `overflow-y-clip`, …) is never put on
 *    the elements whose scroll is the symptom of a kehikko that does not fit (`kehikko-fits`): `html`, `body`,
 *    `#root`, the shell (`data-shell`, the window's height), the canvas (`<main data-canvas>`) and the grid
 *    (`.react-grid-layout`, `<Grid>`). A kehikko too big for the app then scrolls where a person sees it, instead of
 *    being cut off where nobody looks (0.20.0 was noticed because it scrolled). In the stylesheets, in the page's
 *    `index.html`, on those elements in JSX, and set on `document.body`/`documentElement` at run time. What is
 *    there on purpose is listed in CLIP_KEPT, by file, with how many and why: today only the shell's.
 *
 * A finding fails unless `test/ui/allowlist.json` lists it.
 */

const SRC = join(import.meta.dir, '..', '..', 'src')
const HOST = join(SRC, '..')

/** Files that draw `<Progress>` for something that is not an install or update, and what. */
const PROGRESS_USERS: Record<string, string> = {
  'src/canvas/StepProgress.tsx': 'the job progress itself',
  'src/canvas/PerfRecording.tsx': 'how much of a performance recording has run: a timer, not a job',
  'src/canvas/UpdateRow.tsx': 'the desktop app downloading itself: not a module’s install or update, so no StepProgress',
}

function files(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...files(path))
    else if (/\.(tsx|ts)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path)
  }
  return out
}

interface Finding {
  rule: string
  where: string
  detail: string
}

const said = (text: string) => text.replace(/\s+/g, ' ').trim().replace(/\d+/g, '#').slice(0, 80)

const STATE_BG = /\b(?:bg|fill)-(?:red|green|amber|emerald|yellow|orange|rose|lime|destructive|success|warning|info|danger)(?:-\d{2,3})?\b/
/* A self-closing span, div or i, with attributes that may hold expressions two braces deep. */
const EMPTY_TAG = /<(span|div|i)\s((?:[^<>{}]|\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})*?)\/>/g

/** Files that dim with `opacity-NN`, how many times, and what: never words that can be read and pressed. */
const DIMMED: Record<string, [count: number, why: string]> = {
  'src/canvas/FooterBar.tsx': [1, 'a run that cannot be pressed now (aria-disabled)'],
  'src/canvas/PinnedRun.tsx': [1, 'a run that cannot be pressed now (aria-disabled)'],
  'src/canvas/PinnedPlaces.tsx': [2, 'the row being dragged, and a tool that cannot be pressed (aria-disabled)'],
  'src/canvas/settingsKit.tsx': [1, 'a setting that is disabled'],
  'src/canvas/LidClosedSettings.tsx': [1, 'a setting that is disabled'],
  'src/canvas/SettingsSections.tsx': [1, 'a choice that is disabled (cursor-not-allowed)'],
  'src/canvas/ModuleRows.tsx': [1, 'a muted module’s icon, beside its name in muted words'],
  'src/components/ui/skeleton.tsx': [1, 'a skeleton bar: no words'],
}

/* A text colour thinned by an alpha (`text-muted-foreground/70`); `text-sm/6` is a size and its line height. */
const THIN_TEXT = /(?<![\w-])text-(?!(?:xs|sm|base|lg|\d?xl|\[)[/\s'"`])[a-z]+(?:-[a-z]+)*(?:-\d{2,3})?\/\d+/g
/* A bare `opacity-NN` below full (a variant's, `hover:opacity-80`, is not bare). */
const FADED = /(?<![\w:-])opacity-(?:[1-9]\d?)(?![\w-])/g

/* The Radix packages whose content floats over the page. */
const FLOATING = /import \* as (\w+) from '@radix-ui\/react-(?:dropdown-menu|popover|tooltip|select|hover-card|context-menu|menubar|navigation-menu)'/g

/* overflow (any axis) hidden or clipped, as a declaration, a Tailwind class or a style object. */
const CLIP_DECLARED = /\boverflow(?:-[xy]|-block|-inline)?\s*:\s*(?:hidden|clip)\b/
const CLIP_CLASS = /(?<![\w-])(?:[\w-]+:)*overflow(?:-[xy])?-(?:hidden|clip)(?![\w-])/
const CLIP_STYLE = /\boverflow(?:X|Y|Block|Inline)?\s*:\s*['"`](?:hidden|clip)['"`]/
/* A selector's subject (its last compound) that is html, body, the root, the shell, the canvas or the grid. */
const CLIPPED_SUBJECT = /^(?:(?:html|body|main)(?![\w-])|:root(?![\w-])|#root(?![\w-])|.*\[data-(?:canvas|shell)(?:[\]=])|.*\.react-grid-layout(?![\w-]))/
/* In JSX, the opening tag of one of them: the canvas, the grid, the shell. Attributes may hold expressions two braces deep. */
const OPEN_TAG = /<([A-Za-z][\w.]*)((?:\s(?:[^<>{}]|\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})*?)?)\s*\/?>/g
const CLIPPED_TAG = (tag: string, attrs: string) => ['main', 'Grid', 'Responsive', 'ReactGridLayout', 'html', 'body'].includes(tag) || /\bdata-(?:canvas|shell)\b|(?<![\w-])h-screen(?![\w-])/.test(attrs)
/* At run time, on the document's own elements. */
const CLIP_AT_RUN = /(?:body|documentElement)\.(?:style\.overflow\w*\s*=\s*['"`](?:hidden|clip)|style\.setProperty\(\s*['"`]overflow[\w-]*['"`]\s*,\s*['"`](?:hidden|clip)|classList\.(?:add|toggle)\([^)]*overflow(?:-[xy])?-(?:hidden|clip))/

/** Clips on a guarded element that are there on purpose, by file: how many, and why. Only shrinks. */
const CLIP_KEPT: Record<string, [count: number, why: string]> = {
  'src/App.tsx': [
    1,
    'the shell (`flex h-screen flex-col overflow-hidden`): the document never scrolls, or the bar is carried off the screen (`test/shell.test.ts`). It clips nothing of a kehikko: the canvas inside it (`min-h-0 flex-1 overflow-auto`) scrolls where it shows, and `kehikko-fits` fails a container outside the canvas',
  ],
}

/** The guarded elements a JSX source draws, with their attributes: what `lint:no-clip-on-canvas` reads. */
export function clipGuarded(text: string): { tag: string; attrs: string }[] {
  return [...text.matchAll(OPEN_TAG)].map(([, tag = '', attrs = '']) => ({ tag, attrs })).filter(({ tag, attrs }) => CLIPPED_TAG(tag, attrs))
}

/** `lint:no-clip-on-canvas` in a stylesheet (or a page's `<style>`): every rule whose subject is guarded. */
export function clipInCss(file: string, css: string): Finding[] {
  const out: Finding[] = []
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
  for (const [, selectors = '', body = ''] of bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!CLIP_DECLARED.test(body)) continue
    for (const selector of selectors.split(',')) {
      const subject = selector.trim().split(/\s*[\s>+~]\s*/).at(-1) ?? ''
      if (CLIPPED_SUBJECT.test(subject)) out.push({ rule: 'lint:no-clip-on-canvas', where: file, detail: `${said(selector)} { ${said(body.match(CLIP_DECLARED)?.[0] ?? '')} }` })
    }
  }
  return out
}

export function lint(path: string, text: string): Finding[] {
  const file = relative(HOST, path)
  const out: Finding[] = []
  if (file !== 'src/components/ui/progress.tsx') {
    for (const match of text.matchAll(/role=(?:"progressbar"|\{\s*['"]progressbar['"]\s*\})/g)) {
      out.push({ rule: 'lint:progress-only-in-step-progress', where: file, detail: `a hand-made progress bar: ${said(text.slice(match.index, match.index + 60))}` })
    }
    if (/<Progress\b/.test(text) && !Object.hasOwn(PROGRESS_USERS, file)) {
      out.push({ rule: 'lint:progress-only-in-step-progress', where: file, detail: '<Progress> outside StepProgress: a job’s progress is <StepProgress>, anything else is listed in PROGRESS_USERS' })
    }
  }
  for (const match of text.matchAll(/dangerouslySetInnerHTML|\.innerHTML\s*=(?!=)/g)) {
    out.push({ rule: 'lint:no-inner-html', where: file, detail: said(text.slice(Math.max(0, match.index - 20), match.index + 50)) })
  }
  for (const [, name] of text.matchAll(FLOATING)) {
    const contents = [...text.matchAll(new RegExp(`<${name}\\.(?:Sub)?Content\\b`, 'g'))].length
    if (!file.startsWith('src/components/ui/')) {
      if (contents || new RegExp(`<${name}\\.Root\\b`).test(text)) out.push({ rule: 'lint:menu-in-portal', where: file, detail: `${name}'s root or content drawn here: use the shared one in src/components/ui/, which draws it in a portal` })
      continue
    }
    const portals = [...text.matchAll(new RegExp(`<${name}\\.Portal\\b`, 'g'))].length
    if (contents > portals) out.push({ rule: 'lint:menu-in-portal', where: file, detail: `${contents} contents of ${name}, ${portals} in a portal: each content sits in its Portal` })
  }
  for (const match of text.matchAll(THIN_TEXT)) {
    out.push({ rule: 'lint:text-full-strength', where: file, detail: `a text colour thinned: ${match[0]}` })
  }
  const faded = [...text.matchAll(FADED)].length
  const [count, why] = DIMMED[file] ?? [0, '']
  if (faded !== count) {
    out.push({ rule: 'lint:text-full-strength', where: file, detail: `${faded} opacity-NN here, DIMMED lists ${count}${why ? ` (${why})` : ''}: words are a theme colour at full strength` })
  }
  const clips: Finding[] = []
  for (const { tag, attrs } of clipGuarded(text)) {
    const clip = attrs.match(CLIP_CLASS)?.[0] ?? attrs.match(CLIP_STYLE)?.[0]
    if (clip) clips.push({ rule: 'lint:no-clip-on-canvas', where: file, detail: `<${tag}> ${clip}: a kehikko that does not fit scrolls, it is never cut off` })
  }
  for (const match of text.matchAll(new RegExp(CLIP_AT_RUN, 'g'))) {
    clips.push({ rule: 'lint:no-clip-on-canvas', where: file, detail: said(match[0]) })
  }
  const [kept, keptWhy] = CLIP_KEPT[file] ?? [0, '']
  if (clips.length !== kept) out.push(...(kept ? [{ rule: 'lint:no-clip-on-canvas', where: file, detail: `${clips.length} clip(s) on html, body, the shell, the canvas or the grid here, CLIP_KEPT lists ${kept} (${keptWhy})` }] : clips))
  for (const match of text.matchAll(EMPTY_TAG)) {
    const attrs = match[2] ?? ''
    if (!STATE_BG.test(attrs)) continue
    if (/aria-label=|aria-labelledby=|title=|aria-hidden/.test(attrs)) continue
    out.push({ rule: 'lint:not-colour-alone', where: file, detail: `an empty mark in colour with no words: ${said(match[0])}` })
  }
  return out
}

/** The stylesheets of the page, and the page itself (`index.html`, whose `<style>` and `<body>` are read too). */
function sheets(): Finding[] {
  const css = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name)
      return statSync(path).isDirectory() ? css(path) : name.endsWith('.css') ? [path] : []
    })
  const page = readFileSync(join(HOST, 'index.html'), 'utf8')
  const styles = [...page.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)].map((one) => one[1] ?? '').join('\n')
  return [
    ...css(SRC).flatMap((path) => clipInCss(relative(HOST, path), readFileSync(path, 'utf8'))),
    ...clipInCss('index.html', styles),
    ...lint(join(HOST, 'index.html'), page.replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, '').replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '').replace(/<!--[\s\S]*?-->/g, '')).filter((one) => one.rule === 'lint:no-clip-on-canvas'),
  ]
}

test('the rules that are patterns in the source hold, but for what the allow list holds', () => {
  const found = [...files(SRC).flatMap((path) => lint(path, readFileSync(path, 'utf8'))), ...sheets()]
  for (const one of found) console.log(`ui-invariants: ${allowed(one) ? 'allowed' : 'NEW'} ${one.rule} — ${one.where} — ${one.detail}`)
  expect(found.filter((one) => !allowed(one)).map((one) => `${one.rule} — ${one.where} — ${one.detail}`)).toEqual([])
})

test('each lint rule finds what it is for', () => {
  const at = join(SRC, 'canvas', 'Example.tsx')
  expect(lint(at, '<div role="progressbar" aria-valuenow={3} />').map((one) => one.rule)).toEqual(['lint:progress-only-in-step-progress'])
  expect(lint(at, '<Progress value={3} />').map((one) => one.rule)).toEqual(['lint:progress-only-in-step-progress'])
  expect(lint(join(SRC, 'canvas', 'StepProgress.tsx'), '<Progress value={3} />')).toEqual([])
  expect(lint(at, '<p dangerouslySetInnerHTML={{ __html: said }} />').map((one) => one.rule)).toEqual(['lint:no-inner-html'])
  expect(lint(at, 'box.innerHTML = said').map((one) => one.rule)).toEqual(['lint:no-inner-html'])
  expect(lint(at, '<span className="size-2 rounded-full bg-red-500" />').map((one) => one.rule)).toEqual(['lint:not-colour-alone'])
  expect(lint(at, '<span className={cn("size-2", ok ? "bg-emerald-500" : "bg-amber-500")} />').map((one) => one.rule)).toEqual(['lint:not-colour-alone'])
  expect(lint(at, '<span className="size-2 rounded-full bg-red-500" aria-hidden />')).toEqual([])
  expect(lint(at, '<span className="size-2 rounded-full bg-red-500" title="failed" />')).toEqual([])
  expect(lint(at, '<span className="size-2 rounded-full bg-muted" />')).toEqual([])
  expect(lint(at, '<p className="text-muted-foreground/70 text-xs">at</p>').map((one) => one.rule)).toEqual(['lint:text-full-strength'])
  expect(lint(at, '<p className={`text-amber-600/80`}>at</p>').map((one) => one.rule)).toEqual(['lint:text-full-strength'])
  expect(lint(at, '<p className="text-sm/6 text-muted-foreground">at</p>')).toEqual([])
  expect(lint(at, '<b className="block opacity-70">about</b>').map((one) => one.rule)).toEqual(['lint:text-full-strength'])
  expect(lint(at, '<b className="opacity-0 hover:opacity-80 disabled:opacity-50 group-hover:opacity-100">x</b>')).toEqual([])
  const menu = "import * as Menu from '@radix-ui/react-dropdown-menu'\n"
  expect(lint(at, `${menu}<Menu.Root><Menu.Content /></Menu.Root>`).map((one) => one.rule)).toEqual(['lint:menu-in-portal'])
  expect(lint(at, `${menu}<Menu.RadioItem value="a" />`)).toEqual([])
  const ui = join(SRC, 'components', 'ui', 'example.tsx')
  expect(lint(ui, `${menu}<Menu.Content />`).map((one) => one.rule)).toEqual(['lint:menu-in-portal'])
  expect(lint(ui, `${menu}<Menu.Portal><Menu.Content /></Menu.Portal>`)).toEqual([])
})

test('lint:no-clip-on-canvas finds a clip on html, body, the shell, the canvas and the grid, and nowhere else', () => {
  const at = join(SRC, 'canvas', 'Example.tsx')
  const rules = (text: string) => lint(at, text).map((one) => one.rule)
  expect(rules('<main className="relative min-h-0 flex-1 overflow-hidden" data-canvas="">x</main>')).toEqual(['lint:no-clip-on-canvas'])
  expect(rules('<div className="flex h-screen flex-col overflow-y-clip">x</div>')).toEqual(['lint:no-clip-on-canvas'])
  expect(rules("<Grid className={moving ? 'min-h-full in-motion overflow-hidden' : 'min-h-full'} layouts={{ lg: laid }}>x</Grid>")).toEqual(['lint:no-clip-on-canvas'])
  expect(rules("<div data-shell=\"\" style={{ overflowY: 'hidden' }}>x</div>")).toEqual(['lint:no-clip-on-canvas'])
  expect(rules("document.body.style.overflow = 'hidden'")).toEqual(['lint:no-clip-on-canvas'])
  expect(rules("root.documentElement.classList.add('overflow-hidden')")).toEqual(['lint:no-clip-on-canvas'])
  /* Scrolling is what they do: allowed. And a clip anywhere else is another element's business. */
  expect(rules('<main className="relative min-h-0 flex-1 overflow-auto" data-canvas="">x</main>')).toEqual([])
  expect(rules('<div className="relative flex h-full flex-col overflow-hidden rounded-lg border">x</div>')).toEqual([])
  const css = (text: string) => clipInCss('src/x.css', text).map((one) => one.detail)
  expect(css('@layer base { body { overflow: hidden; } }')).toHaveLength(1)
  expect(css('html.dark, :root { overflow-y: clip }')).toHaveLength(2)
  expect(css('main[data-canvas] { overflow: hidden }')).toHaveLength(1)
  expect(css('.react-grid-layout:not(.in-motion) { overflow-x: hidden }')).toHaveLength(1)
  expect(css('/* body { overflow: hidden } */ .react-grid-layout .react-grid-item { overflow: hidden } html[data-x] .container-frame { overflow: hidden }')).toEqual([])
  expect(css('body { overflow: auto }')).toEqual([])
})

test('lint:no-clip-on-canvas keeps only what CLIP_KEPT lists: the shell, one window tall', () => {
  const app = join(HOST, 'src', 'App.tsx')
  expect(lint(app, '<div className="flex h-screen flex-col overflow-hidden" data-shell="">x</div>')).toEqual([])
  expect(lint(app, '<div className="flex h-screen flex-col overflow-hidden" data-shell=""><main className="overflow-hidden" data-canvas="">x</main></div>').map((one) => one.rule)).toEqual(['lint:no-clip-on-canvas'])
})

test('lint:no-clip-on-canvas sees the shell, the canvas and the grid where they are drawn: it cannot go blind', () => {
  const read = (file: string) => clipGuarded(readFileSync(join(HOST, file), 'utf8'))
  expect(read('src/App.tsx').filter((one) => /\bdata-shell\b/.test(one.attrs))).toHaveLength(1)
  expect(read('src/app/CanvasSurface.tsx').filter((one) => one.tag === 'main' && /\bdata-canvas\b/.test(one.attrs))).toHaveLength(1)
  expect(read('src/app/CanvasGrid.tsx').filter((one) => one.tag === 'Grid' && /\bmaxRows=/.test(one.attrs))).toHaveLength(1)
})
