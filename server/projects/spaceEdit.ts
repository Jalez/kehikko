import type { SpaceNode, SpaceSection, SpacesSectionsParams } from 'kehikot-module-protocol'

import type { HeldNode } from '../../src/shared/spaceHeld.ts'
import type { TreeWrite } from '../base/hostTree.ts'
import type { SpacesFile } from './spacesFile.ts'

/**
 * What an edit of the tree of spaces answers and is made with, shared by the one writer (`editSpaces` in `spaces.ts`)
 * and the edits it hands on (`spaceSections.ts`), so neither imports the other's file for a type.
 */

/** Protocol 2.158.0: one edit of a space's sections, anyone's (`spaceSections.ts`). Moves nobody's place in the tree, so no conversation is told. */
export type SpaceSectionsEdit = { sections: SpacesSectionsParams }

/** Protocol 2.159.0: a space's summary, anyone's (`spaceSummary.ts`). Moves nobody's place in the tree, so no conversation is told. */
export type SpaceDescribeEdit = { describe: { path: string[]; summary: string } }

/** An edit of what a space's own record says of it (its sections, its summary): no place in the tree moves. */
export type SpaceOwnEdit = SpaceSectionsEdit | SpaceDescribeEdit

/** Whether an edit is one of a space's own record (`SpaceOwnEdit`). */
export const isOwnEdit = (edit: object): edit is SpaceOwnEdit => 'sections' in edit || 'describe' in edit

/** The space an edit of its own record is about (`[]`: Root's sections). */
export const ownEditAbout = (edit: SpaceOwnEdit): string[] => ('sections' in edit ? edit.sections.space : edit.describe.path)

export interface SpaceEdited {
  outcome: 'changed' | 'unchanged' | 'declined' | 'no-such-space' | 'confirm'
  why: string
  /** The space the edit was about, by its path, as it stands after (null when removed or refused). */
  path: string[] | null
  /** The tree as it reads after the call. */
  tree: SpaceNode[]
  /** For a move to another parent that was written: where it was and where it is. */
  moved?: { from: string[]; to: string[] }
  /** For an edit of sections that was made or was so already: the section it was about, and the space's sections after. */
  sectioned?: { section: string | null; sections: SpaceSection[] }
}

/** What an edit of the tree is made with: the file's tree and the shown one, and the writer's own ways to answer and write. */
export interface MoveTools {
  tree: HeldNode[]
  view: HeldNode[]
  file: SpacesFile | null
  refused: (outcome: SpaceEdited['outcome'], why: string) => SpaceEdited
  save: (tree: HeldNode[], path: string[] | null, how?: TreeWrite) => SpaceEdited
  write: (tree: HeldNode[], how?: TreeWrite) => string | null
  missing: (path: readonly string[]) => SpaceEdited
}
