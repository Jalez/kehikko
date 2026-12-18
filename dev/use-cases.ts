/**
 * `bun run check:use-cases`: the use cases (`docs/use-cases.md`) as a list, and `behaviour/uncovered.json` only
 * shrinking.
 *
 * That the scenarios and the use cases hold each other — every scenario names a use case there is (`@UC-…` tags in
 * `behaviour/features/*.feature`), and every use case has a scenario or is on the uncovered list, which names only
 * use cases that have none — is the Gherkin runner's own check, a test of the behaviour suite
 * (`behaviour/features.behaviour.ts`). This holds what the runner cannot: an id said twice in the document, and an
 * id put on the uncovered list since the branch merged into (a use case added now comes with its scenario).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { baseCommit, listAt, report } from './ratchet.ts'

const HOST = join(import.meta.dir, '..')
const DOC = 'docs/use-cases.md'
const UNCOVERED = 'behaviour/uncovered.json'

/** The ids the document declares, in order: a list line that starts with the id, `- **UC-…** what I can do`. */
export const idsIn = (doc: string): string[] => [...doc.matchAll(/^- \*\*(UC-[A-Z0-9-]+)\*\* \S/gm)].map((match) => match[1]!)

export function problemsOf(ids: readonly string[], uncovered: readonly string[], base: readonly string[] | null): string[] {
  const said: string[] = []
  for (const id of new Set(ids)) if (ids.indexOf(id) !== ids.lastIndexOf(id)) said.push(`${id} is there twice.`)
  for (const id of uncovered) if (base && !base.includes(id)) said.push(`${id} was added to ${UNCOVERED}, which only shrinks.`)
  return said
}

if (import.meta.main) {
  const ids = idsIn(readFileSync(join(HOST, DOC), 'utf8'))
  const uncovered = JSON.parse(readFileSync(join(HOST, UNCOVERED), 'utf8')) as string[]
  const problems = problemsOf(ids, uncovered, listAt(baseCommit(), UNCOVERED))
  process.exit(report(DOC, problems, `${DOC}: ${ids.length} use cases, ${uncovered.length} still uncovered (the behaviour suite holds the rest).`))
}
