import { editSections, nodeAt, spacesSectionsParams, type SpaceSection, type SpacesSectionsParams, type SpacesSectionsResult } from 'kehikot-module-protocol'

import type { HeldNode } from '../../src/shared/spaceHeld.ts'
import type { MoveTools, SpaceEdited, SpaceSectionsEdit } from './spaceEdit.ts'

/**
 * A space's sections (protocol 2.158.0, `space-sections.ts`): an ordered list of named groups its children fall into,
 * at every depth — Root's in Root's record, every other space's in its own record, each child's `section` in the
 * child's. Made by the tree's one writer (`editSpaces` in `spaces.ts`, which calls `editSectionsOf`), so a section edit
 * is written, read back and told as every edit of the tree is: `CONTENT_SPACES` to modules, the spaces to every page.
 *
 * Sections have no owner: the person on a module's page, any module's server and any agent through `edit_space` make
 * the same edit, by the protocol's one rule (`editSections`). Nothing here is the person's alone, and nothing is
 * paced: an edit of sections moves no space and tells no conversation.
 */

/** A space's own sections in the file's tree (`[]` is Root's, kept beside the tree). */
function sectionsAt(tree: HeldNode[], file: MoveTools['file'], space: readonly string[]): { sections: SpaceSection[]; children: HeldNode[]; node: HeldNode | null } {
  if (!space.length) return { sections: file?.sections ?? [], children: tree, node: null }
  const node = nodeAt(tree, space) as HeldNode | null
  return { sections: node?.sections ?? [], children: node?.children ?? [], node }
}

/** One edit of a space's sections, applied to the file's tree and written by the writer's own `write`. Never throws. */
export function editSectionsOf(asked: SpacesSectionsParams, { tree, view, file, refused, write, missing }: MoveTools): SpaceEdited {
  const { space } = asked
  if (space.length && !nodeAt(view, space)) return missing(space)
  /* A child is placed only among the spaces shown: a deleted one is out of the tree. */
  if (asked.act === 'place') {
    const shown = space.length ? (nodeAt(view, space)?.children ?? []) : view
    if (!shown.some((one) => one.id === asked.child)) return refused('no-such-space', `There is no space ${asked.child} in ${space.length ? space.join('/') : 'Root'}.`)
  }
  const here = sectionsAt(tree, file, space)
  const done = editSections(here.sections, here.children, asked)
  if (done.outcome === 'declined') return refused('declined', done.why)
  if (done.outcome === 'unchanged') return { outcome: 'unchanged', why: '', path: [...space], tree: view, sectioned: { section: done.section, sections: done.sections } }
  if (here.node) {
    if (done.sections.length) here.node.sections = done.sections
    else delete here.node.sections
  }
  for (const [id, section] of done.placed) {
    const child = here.children.find((one) => one.id === id)
    if (!child) continue
    if (section) child.section = section
    else delete child.section
  }
  const failed = write(tree, here.node ? {} : { sections: done.sections })
  if (failed) return refused('declined', failed)
  return { outcome: 'changed', why: '', path: [...space], tree: view, sectioned: { section: done.section, sections: done.sections } }
}

/**
 * `spaces.sections` answered, from a page or a server (protocol 2.158.0): the params checked by the protocol's schema,
 * the edit made by `edited` (the server's one way to make and tell an edit of the tree), and its outcome said in the
 * method's own shape. Every refusal is `declined` with why.
 */
export function spacesSectionsBy<P>(project: P, raw: unknown, edited: (project: P, edit: SpaceSectionsEdit) => SpaceEdited): SpacesSectionsResult {
  const parsed = spacesSectionsParams.safeParse(raw ?? {})
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { outcome: 'declined', why: `That is not an edit of sections: ${issue?.path.join('.') || 'params'} — ${issue?.message ?? 'malformed'}.`, section: null, sections: [] }
  }
  const done = edited(project, { sections: parsed.data })
  if ((done.outcome === 'changed' || done.outcome === 'unchanged') && done.sectioned) {
    return { outcome: done.outcome, why: '', section: done.sectioned.section, sections: done.sectioned.sections }
  }
  return { outcome: 'declined', why: done.why || 'Nothing was changed.', section: null, sections: [] }
}
