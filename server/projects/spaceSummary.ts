import { nodeAt, spacesDescribeParams, summaryRefusal, summaryText, type SpacesDescribeResult } from 'kehikot-module-protocol'

import type { HeldNode } from '../../src/shared/spaceHeld.ts'
import type { MoveTools, SpaceDescribeEdit, SpaceEdited } from './spaceEdit.ts'

/**
 * A space's summary (protocol 2.159.0, `space-summary.ts`): what the space provides, in at most 10 words, kept in the
 * space's own record at every depth. Made by the tree's one writer (`editSpaces` in `spaces.ts`, which calls
 * `describeSpaceOf`), so it is written, read back and told as every edit of the tree is: `CONTENT_SPACES` to modules,
 * the spaces to every page.
 *
 * Summaries have no owner: the person in the space picker, any module's page or server (`spaces.describe`) and any
 * agent (`edit_space` describe) make the same edit, held to the protocol's one check (`summaryRefusal`). Nothing is
 * paced and no conversation is told: a summary moves no space. Root is the project itself and has none.
 */

/**
 * The describe in a request body or a tool's arguments — `describe: { path, summary }` — or null when there is none.
 * The summary is passed on as said: the writer holds it to `summaryRefusal`, so a bad one is refused with its words.
 */
export function describeEditIn(raw: unknown): SpaceDescribeEdit | null {
  const asked = raw && typeof raw === 'object' ? (raw as { describe?: unknown }).describe : undefined
  if (!asked || typeof asked !== 'object') return null
  const { path, summary } = asked as { path?: unknown; summary?: unknown }
  const ids = Array.isArray(path) && path.every((one) => typeof one === 'string') ? (path as string[]) : []
  return { describe: { path: ids, summary: typeof summary === 'string' ? summary : '' } }
}

/** One space's summary, set on the file's tree and written by the writer's own `save`. Never throws. */
export function describeSpaceOf({ path, summary }: SpaceDescribeEdit['describe'], { tree, view, refused, save, missing }: MoveTools): SpaceEdited {
  if (!path.length) return refused('declined', 'Root is the project itself; it has no summary of its own. Describe one of its spaces.')
  const shown = nodeAt(view, path) as HeldNode | null
  if (!shown) return missing(path)
  const why = summaryRefusal(summary)
  if (why) return refused('declined', why)
  const text = summaryText(summary)
  if (shown.summary === text) return { outcome: 'unchanged', why: '', path: [...path], tree: view }
  ;(nodeAt(tree, path) as HeldNode).summary = text
  return save(tree, [...path])
}

/**
 * `spaces.describe` answered, from a page or a server (protocol 2.159.0): the params checked by the protocol's schema,
 * the edit made by `edited` (the server's one way to make and tell an edit of the tree) for the project at `root`, and
 * its outcome said in the method's own shape. Every refusal is `declined` with why.
 */
export function spacesDescribeAt<P extends { path: string }>(
  projectAt: (root: string) => P | null,
  edited: (project: P, edit: SpaceDescribeEdit) => SpaceEdited,
): (root: string, raw: unknown) => SpacesDescribeResult {
  return (root, raw) => {
    const project = projectAt(root)
    if (!project) return { outcome: 'declined', why: 'This host holds no project at that folder.', summary: null }
    const parsed = spacesDescribeParams.safeParse(raw ?? {})
    if (!parsed.success) {
      const issue = parsed.error.issues[0]
      return { outcome: 'declined', why: `That is not a space’s summary: ${issue?.path.join('.') || 'params'} — ${issue?.message ?? 'malformed'}`, summary: null }
    }
    const done = edited(project, { describe: { path: [...parsed.data.space], summary: parsed.data.summary } })
    /* The summary as kept: `spaceSummaryInput` made it `summaryText`, as the writer does. */
    if (done.outcome === 'changed' || done.outcome === 'unchanged') return { outcome: done.outcome, why: '', summary: parsed.data.summary }
    return { outcome: 'declined', why: done.why || 'Nothing was changed.', summary: null }
  }
}
