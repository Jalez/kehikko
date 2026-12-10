import { LIMITS, missingSummaryLine, nodeAt, spaceAt, spaceSaid } from 'kehikot-module-protocol'

import type { HeldNode } from '../../../src/shared/spaceHeld.ts'
import { editSpaces, spaceTreeView } from '../../projects/spaces.ts'
import { describeEditIn } from '../../projects/spaceSummary.ts'
import type { Door } from '../door.ts'

/**
 * `edit_space`'s summaries (protocol 2.159.0): every space says what it provides in at most
 * `LIMITS.SPACE_SUMMARY_WORDS` words, shown on its node of a map. `create.summary` is required (`create_epic` and
 * `set_parts` add take it too); `describe: { path, summary }` changes one — the same edit a module asks with
 * `spaces.describe` and the person makes in the space picker, by the same writer (`editSpaces`), told the same way.
 * Summaries have no owner: any agent may write any space's.
 */

/** What a summary is, said wherever a tool takes one. */
export const SUMMARY_IS = `What the space provides, in at most ${LIMITS.SPACE_SUMMARY_WORDS} words (e.g. "Sign-in, sessions and password resets"). Shown on its node of a map.`

/** What edit_space's description says of summaries. */
export const SUMMARY_SAID =
  `Every space has a summary: what it provides, in at most ${LIMITS.SPACE_SUMMARY_WORDS} words, shown on its node of a map. `
  + 'create requires summary; describe: { path, summary } gives a space one or changes it, at any depth. A space made '
  + 'before summaries has none: when you work in a space whose sub-spaces lack one (my_place says which), describe each. '
  + 'Summaries have no owner: you, the person and any module may change one.'

/** The JSON schema of `summary` in a create (edit_space, create_epic, set_parts add). */
export const SUMMARY_PROPERTY = { type: 'string', description: SUMMARY_IS } as const

/** The JSON schema of `describe` in edit_space's arguments. */
export const DESCRIBE_PROPERTY = {
  type: 'object',
  description: 'A space’s summary, given or changed: path (its ids from the top) and summary.',
  properties: { path: { type: 'array', items: { type: 'string' } }, summary: SUMMARY_PROPERTY },
  required: ['path', 'summary'],
} as const

/**
 * What my_place says of the sub-spaces of a space (`[]`: Root's top-level spaces) that have no summary yet: each named,
 * and how to give one (`missingSummaryLine`). The same at Root and at every depth. Empty when every one has one.
 */
export function missingSummaryWords(root: string, space: readonly string[]): string {
  const tree = spaceTreeView(root) as HeldNode[]
  const children = space.length ? ((nodeAt(tree, space) as HeldNode | null)?.children ?? []) : tree
  return missingSummaryLine(children) ?? ''
}

/** `describe` in edit_space: one space's summary, made and told. */
export function describeSpaceAt(project: { id: number; path: string; name: string }, args: Record<string, unknown>, door: Pick<Door, 'epicsChanged'>): { text: string; failed: boolean } {
  const edit = describeEditIn(args)!
  const done = editSpaces(project.path, edit)
  if (done.outcome === 'unchanged') return { text: 'Already so; nothing was changed.', failed: false }
  if (done.outcome !== 'changed') return { text: `nothing was changed — ${done.why}`, failed: true }
  door.epicsChanged(project.id)
  const path = edit.describe.path
  return { text: `Done. ${spaceSaid(spaceAt(done.tree, path) ?? path.map((id) => ({ id })))} in ${project.name} now says what it provides.`, failed: false }
}
