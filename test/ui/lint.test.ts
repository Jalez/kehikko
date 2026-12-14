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
})
