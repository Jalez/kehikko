/**
 * What the behaviour scenarios declared in this process (`behaviour/dsl.ts`), for `docs/behaviour.md`.
 *
 * Its own module because `dsl.ts` exports a step called `then`: a module namespace with a `then` is a thenable,
 * so `await import('dsl.ts')` never settles. `dev/behaviour.ts` imports this one instead.
 */
import type { Keyword } from './dsl.ts'

/** A use case's id in `docs/use-cases.md`. */
export type UseCase = `UC-${string}`

/** A scenario as the document reads it. */
export interface Declared {
  feature: string
  file: string
  name: string
  tier: Tier
  /** The use cases it covers, by their ids in `docs/use-cases.md`. */
  covers: UseCase[]
  steps: { keyword: Keyword; text: string }[]
  /** For an outline: the placeholder columns and each example's words. */
  examples?: { columns: string[]; rows: string[][] }
}

export interface DeclaredFeature {
  name: string
  file: string
  about: string[]
  scenarios: Declared[]
}

/**
 * `quick`: a real host and real module servers, spoken to as the page and the agents do — on every pull request.
 * `screens`: the page itself in a browser — on bee only (`dev/bee-browser-tests.sh`), never on the Mac.
 */
export type Tier = 'quick' | 'screens'

/** Every feature declared in this process, in order: what the document is made from. */
export const declared: DeclaredFeature[] = []
