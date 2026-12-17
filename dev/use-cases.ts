/**
 * `bun run check:use-cases`: the use cases (`docs/use-cases.md`) and the scenarios (`behaviour/*.behaviour.ts`) hold
 * each other. Every scenario covers a use case there is, and every use case is covered by a scenario or is listed in
 * `behaviour/uncovered.json`, which only shrinks: a use case added now comes with its scenario.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { Declared } from '../behaviour/registry.ts'
import { collect } from './behaviour.ts'
import { baseCommit, listAt, report } from './ratchet.ts'

const HOST = join(import.meta.dir, '..')
const DOC = 'docs/use-cases.md'
const UNCOVERED = 'behaviour/uncovered.json'

/** The ids the document declares, in order: a list line that starts with the id, `- **UC-…** what I can do`. */
export const idsIn = (doc: string): string[] => [...doc.matchAll(/^- \*\*(UC-[A-Z0-9-]+)\*\* \S/gm)].map((match) => match[1]!)

export function problemsOf(ids: readonly string[], scenarios: readonly Pick<Declared, 'name' | 'file' | 'covers'>[], uncovered: readonly string[], base: readonly string[] | null): string[] {
  const said: string[] = []
  const known = new Set(ids)
  const covered = new Set(scenarios.flatMap((one) => one.covers))
  const open = new Set(uncovered)
  for (const id of known) if (ids.indexOf(id) !== ids.lastIndexOf(id)) said.push(`${id} is there twice.`)
  for (const one of scenarios) {
    if (!one.covers.length) said.push(`"${one.name}" (${one.file}) covers no use case.`)
    for (const id of one.covers) if (!known.has(id)) said.push(`"${one.name}" (${one.file}) covers ${id}, which is not in ${DOC}.`)
  }
  for (const id of known) if (!covered.has(id) && !open.has(id)) said.push(`${id} has no scenario: write one that covers it.`)
  for (const id of open) {
    if (!known.has(id)) said.push(`${UNCOVERED} lists ${id}, which is not in ${DOC}.`)
    else if (covered.has(id)) said.push(`${id} is covered now: take it off ${UNCOVERED}.`)
    if (base && !base.includes(id)) said.push(`${id} was added to ${UNCOVERED}, which only shrinks.`)
  }
  return said
}

if (import.meta.main) {
  const ids = idsIn(readFileSync(join(HOST, DOC), 'utf8'))
  const uncovered = JSON.parse(readFileSync(join(HOST, UNCOVERED), 'utf8')) as string[]
  const scenarios = (await collect()).flatMap((one) => one.scenarios)
  const problems = problemsOf(ids, scenarios, uncovered, listAt(baseCommit(), UNCOVERED))
  process.exit(report(DOC, problems, `${DOC}: ${ids.length} use cases, ${ids.length - uncovered.length} covered by ${scenarios.length} scenarios, ${uncovered.length} still uncovered.`))
}
