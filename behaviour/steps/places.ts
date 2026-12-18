/**
 * One sentence of an outline, said at several places.
 *
 * A `.feature` outline puts the example's words in for `<space>`, so `an agent renames <space> to "Renamed"` runs as
 * `an agent renames Auth › Login › Errors to "Renamed"`. A place's words have spaces in them, which no cucumber
 * parameter (`{string}`, `{int}`, `{word}`) takes, and the step needs the place itself (its ids), not its words. So
 * `atEach` defines the sentence once per row, each with that row's words put in for `<name>`, and hands the step
 * the row. A row a feature never says is a definition no sentence uses, which the runner fails: give it only the
 * rows the features say.
 *
 * Gherkin hands a step its own words and nothing else, so a later step of the outline that does not name the place
 * ("the space is called …", "Invoices still uses …") cannot read it from its sentence. A step `atEach` defines keeps
 * its row in the world, and such a step reads it back with `named`: the place the scenario named last.
 */
import type { StepDefinition } from 'kehikot-module-protocol/testing/gherkin'

export type Define<W> = (pattern: string, run: StepDefinition<W>['run']) => void

const NAMED = Symbol('the row the scenario named last')

export function atEach<W, R extends object>(define: Define<W>, pattern: string, rows: readonly R[], run: (world: W, row: R, ...args: (string | number)[]) => unknown) {
  const said = new Set<string>()
  for (const row of rows) {
    const sentence = pattern.replace(/<([a-z]+)>/g, (whole, name: string) => {
      const words = (row as Record<string, unknown>)[name]
      return typeof words === 'string' ? words : whole
    })
    if (said.has(sentence)) continue
    said.add(sentence)
    define(sentence, (world, ...args) => {
      ;(world as { [NAMED]?: object })[NAMED] = row
      return run(world, row, ...args)
    })
  }
}

/** The row of the place the scenario named last (`atEach`). */
export function named<R extends object>(world: unknown): R {
  const row = (world as { [NAMED]?: object })[NAMED]
  if (!row) throw new Error('no step before this one named the place it is about')
  return row as R
}
