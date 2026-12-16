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
  for (const match of text.matchAll(EMPTY_TAG)) {
    const attrs = match[2] ?? ''
    if (!STATE_BG.test(attrs)) continue
    if (/aria-label=|aria-labelledby=|title=|aria-hidden/.test(attrs)) continue
    out.push({ rule: 'lint:not-colour-alone', where: file, detail: `an empty mark in colour with no words: ${said(match[0])}` })
  }
  return out
}

test('the rules that are patterns in the source hold, but for what the allow list holds', () => {
  const found = files(SRC).flatMap((path) => lint(path, readFileSync(path, 'utf8')))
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
