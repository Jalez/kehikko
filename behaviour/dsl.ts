/**
 * The words the behaviour suite is written in: features, scenarios and their `given / when / then` steps.
 *
 * A scenario is DATA — a name and a list of steps, each a sentence in the person's words and the code that
 * makes it true or checks it — so the same declaration is both the test and its line in `docs/behaviour.md`
 * and `behaviour/features/` (`dev/behaviour.ts`). The sentence cannot drift from what runs: it is the step's name, and a failure
 * says which step failed in its words.
 *
 * Under `bun test` each scenario is one test, run in a world of its own (a fresh host and data folder, made by
 * the feature's `world`), its steps in order, and failing on what went wrong behind it as well (`problems`).
 * No retries. Collecting for the document (`BEHAVIOUR_COLLECT=1`) only records the declarations.
 *
 * An outline is one behaviour said for several places — the recursive rule, checked: what is about spaces is
 * asserted at Root, at depth 1 and deep down, with the same steps (`<space>` in a sentence is the example's
 * value). Each example is a test of its own.
 */

import { describe, test } from 'bun:test'

import { browserTest } from '../test/browser-gate.ts'
import { declared, type DeclaredFeature, type Tier, type UseCase } from './registry.ts'

export type Keyword = 'Given' | 'When' | 'Then' | 'And' | 'But'

export interface Step<W> {
  keyword: Keyword
  text: string
  run: (world: W) => unknown | Promise<unknown>
}

const step =
  (keyword: Keyword) =>
  <W>(text: string, run: (world: W) => unknown | Promise<unknown>): Step<W> => ({ keyword, text, run })
export const given = step('Given')
export const when = step('When')
export const then = step('Then')
export const and = step('And')

/** One row of an outline: the words put in for `<name>` placeholders, and anything the steps need. */
export interface Example {
  readonly [name: string]: unknown
}

/** What a world must offer: its own end, and what went wrong behind the scenario. */
export interface World {
  problems(): string[] | Promise<string[]>
  end(): Promise<void>
}

const COLLECT = process.env.BEHAVIOUR_COLLECT === '1'


const SCENARIO_MS = 60_000
const SCREENS_MS = 240_000

const filled = (text: string, example: Example | null): string =>
  example ? text.replace(/<([a-z][a-z0-9 ]*)>/gi, (whole, name: string) => (typeof example[name] === 'string' ? (example[name] as string) : whole)) : text

async function play<W extends World>(make: () => Promise<W>, steps: readonly Step<W>[], example: Example | null): Promise<void> {
  const world = await make()
  let failed: unknown = null
  try {
    for (const one of steps) {
      const said = `${one.keyword} ${filled(one.text, example)}`
      try {
        await one.run(world)
      } catch (error) {
        const why = error instanceof Error ? error.message : String(error)
        const wrapped = new Error(`${said}\n    ${why.split('\n').join('\n    ')}`)
        if (error instanceof Error && error.stack) wrapped.stack = `${wrapped.message}\n${error.stack.split('\n').slice(1).join('\n')}`
        throw wrapped
      }
      const behind = await world.problems()
      if (behind.length) throw new Error(`${said}\n    went wrong behind it:\n    ${behind.join('\n    ')}`)
    }
  } catch (error) {
    failed = error
  } finally {
    await world.end().catch((error) => {
      failed ??= error
    })
  }
  if (failed) throw failed
}

/** What a scenario says about itself: the use cases it covers (`dev/use-cases.ts` holds both ways). */
export interface About {
  covers: readonly [UseCase, ...UseCase[]]
}

export interface FeatureWords<W extends World> {
  /** One behaviour, one test. */
  scenario(name: string, about: About, steps: readonly Step<W>[]): void
  /** One behaviour said for each example; `<column>` in a step's sentence is the example's words. */
  outline<E extends Example>(name: string, about: About, examples: readonly E[], steps: (example: E) => readonly Step<W>[]): void
}

/**
 * A feature: a heading, a few lines of what it is about in the person's words, the world each of its scenarios
 * runs in, and its scenarios. `file` is the spec's own `import.meta.path`, for the document.
 */
export function feature<W extends World>(
  name: string,
  options: { file: string; about: readonly string[]; tier?: Tier; world: (scenario: string) => Promise<W> },
  body: (words: FeatureWords<W>) => void,
): void {
  const tier = options.tier ?? 'quick'
  const file = options.file.replace(/^.*\/behaviour\//, 'behaviour/')
  const record: DeclaredFeature = { name, file, about: [...options.about], scenarios: [] }
  declared.push(record)
  const define = (title: string, run: () => Promise<void>) => {
    if (COLLECT) return
    if (tier === 'screens') browserTest(title, run, SCREENS_MS)
    else test(title, run, SCENARIO_MS)
  }
  const words: FeatureWords<W> = {
    scenario(title, { covers }, steps) {
      record.scenarios.push({ feature: name, file, name: title, tier, covers: [...covers], steps: steps.map(({ keyword, text }) => ({ keyword, text })) })
      define(title, () => play(() => options.world(title), steps, null))
    },
    outline(title, { covers }, examples, stepsOf) {
      if (!examples.length) throw new Error(`the outline "${title}" has no examples`)
      const first = stepsOf(examples[0]!)
      const columns = [...new Set(first.flatMap((one) => [...one.text.matchAll(/<([a-z][a-z0-9 ]*)>/gi)].map((match) => match[1]!)))]
      for (const example of examples) {
        const steps = stepsOf(example)
        if (steps.map((one) => one.text).join('\n') !== first.map((one) => one.text).join('\n')) throw new Error(`the outline "${title}" says different steps for different examples`)
      }
      record.scenarios.push({
        feature: name,
        file,
        name: title,
        tier,
        covers: [...covers],
        steps: first.map(({ keyword, text }) => ({ keyword, text })),
        examples: { columns, rows: examples.map((example) => columns.map((column) => String(example[column] ?? ''))) },
      })
      for (const example of examples) {
        const label = columns.map((column) => String(example[column] ?? '')).join(', ')
        define(`${title} — ${label}`, () => play(() => options.world(`${title} ${label}`), stepsOf(example), example))
      }
    },
  }
  if (COLLECT) body(words)
  else describe(name, () => body(words))
}
