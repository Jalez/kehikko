import type { ActivityItem } from 'kehikot-module-protocol'

import type { HOST_LISTS } from '../../src/shared/hostIds.ts'
import type { Project } from '../projects/projects.ts'
import { migrateTree, waitsForTreeMove } from '../projects/treeMigration.ts'
import type { Inbox } from './inbox.ts'

/**
 * The move to the tree of spaces for a project whose `.kehikot` git tracks (protocol 2.136.0).
 *
 * Opening a project never changes what git tracks, so such a project is not moved by itself (`migrateTree`): it is
 * read flat, as before, and the host's own Inbox line offers the move. The person's press on Move it does the same
 * staged move every other project had, and leaves the result as ordinary uncommitted changes for them to commit.
 * Not now dismisses the line. No tool presses it: the Inbox's answers are the page's (`PAGE_ONLY`).
 */

/** The host's own Inbox list for the offer. */
export const TREE_INBOX_MODULE: (typeof HOST_LISTS)[number] = 'kehikko.tree'
/** The one line of it. */
export const TREE_OFFER_ID = 'move-to-tree'

export const TREE_OFFER_SAYS = {
  label: 'Move this project’s data into the tree of spaces',
  detail:
    'Git tracks this project’s .kehikot, so Kehikot did not move it by itself and reads it as before. Move it does the move every other project had and leaves it as uncommitted changes for you to commit; .kehikot/host is kept as it was.',
  choices: { move: 'Move it', later: 'Not now' },
  moved: 'Moved. The changes are in the project’s .kehikot, not committed: commit them when you are ready.',
} as const

export interface TreeOfferDeps {
  inbox: Pick<Inbox, 'report' | 'dismiss'>
  projectById(id: number): Project | null
  changed(project: number, rev: number): void
  /** Who the host speaks as in the Inbox. */
  by: string
  log?: (line: string) => void
}

export function treeOfferDesk(deps: TreeOfferDeps) {
  /** The line, or none, as the project stands now. */
  function say(project: Project): void {
    if (project.missing) return
    const items: ActivityItem[] = waitsForTreeMove(project.path)
      ? [
          {
            id: TREE_OFFER_ID,
            state: 'attention',
            priority: 'low',
            label: TREE_OFFER_SAYS.label,
            detail: TREE_OFFER_SAYS.detail,
            question: { text: TREE_OFFER_SAYS.label, choices: [TREE_OFFER_SAYS.choices.move, TREE_OFFER_SAYS.choices.later], to: { module: TREE_INBOX_MODULE, session: TREE_OFFER_ID } },
          } as ActivityItem,
        ]
      : []
    const out = deps.inbox.report(project.id, TREE_INBOX_MODULE, deps.by, items, { origin: 'host' })
    deps.changed(project.id, out.rev)
  }

  /** The person's press: Move it, or Not now. */
  function answer(projectId: number, id: string, text: string): Promise<{ ok: true; said: string } | { ok: false; why: string }> {
    const project = deps.projectById(projectId)
    if (!project || id !== TREE_OFFER_ID) return Promise.resolve({ ok: false, why: 'That line is not one Kehikot keeps.' })
    if (text === TREE_OFFER_SAYS.choices.later) {
      const out = deps.inbox.dismiss(projectId, [{ module: TREE_INBOX_MODULE, id: TREE_OFFER_ID }])
      deps.changed(projectId, out.rev)
      return Promise.resolve({ ok: true, said: '' })
    }
    if (text !== TREE_OFFER_SAYS.choices.move) return Promise.resolve({ ok: false, why: `Press “${TREE_OFFER_SAYS.choices.move}” or “${TREE_OFFER_SAYS.choices.later}”.` })
    if (!waitsForTreeMove(project.path)) {
      say(project)
      return Promise.resolve({ ok: true, said: '' })
    }
    const done = migrateTree(project.path, deps.log, undefined, undefined, 'asked')
    say(project)
    return Promise.resolve(done.outcome === 'moved' ? { ok: true, said: TREE_OFFER_SAYS.moved } : { ok: false, why: `The data was not moved: ${done.why ?? 'it did not read back as it was'}. Nothing changed.` })
  }

  return { say, answer }
}
