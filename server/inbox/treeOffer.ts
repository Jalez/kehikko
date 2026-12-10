import type { ActivityItem } from 'kehikot-module-protocol'

import type { HOST_LISTS } from '../../src/shared/hostIds.ts'
import { treeSwitched } from '../base/hostTree.ts'
import type { Project } from '../projects/projects.ts'
import { moveTreeNow, waitsForTreeMove } from '../projects/treeMigration.ts'
import type { Inbox } from './inbox.ts'

/** What a move says with no log given: the same lines start says, to the console. */
const NO_LOG = (line: string): void => console.warn(line)

/**
 * The move to the tree of spaces for a project whose `.kehikot` git tracks (protocol 2.136.0).
 *
 * Opening a project never changes what git tracks, so such a project is not moved by itself (`migrateTree`): it is
 * read flat, as before, and the host's own Inbox line offers the move. The person's press on Move it does the same
 * staged move every other project had, and leaves the result as ordinary uncommitted changes for them to commit.
 * Not now dismisses the line. No tool presses it: the Inbox's answers are the page's (`PAGE_ONLY`).
 *
 * An agent that meets a project still in the layout from before (a module refuses a space below an epic) asks at the
 * door (`move_to_tree`, `ask`): a project Kehikot moves by itself is moved now, the same move as at start, and the
 * answer says why when it was not; a `.kehikot` git tracks is never moved for the person — the line is shown to them
 * again (back from Not now too), and the answer says it waits for their press.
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

/** What `move_to_tree` answers, by what it found. */
export const TREE_ASK_SAYS = {
  already: (name: string) => `${name} is on the tree of spaces already: every module reads and writes it per space. Nothing was moved.`,
  moved: (name: string) =>
    `Moved ${name}’s data into the tree of spaces. The old folders are kept as they were; each module moves its own data the next time it reads the project.`,
  asked: (name: string) =>
    `Git tracks ${name}’s .kehikot, so Kehikot does not move it without the person: its Inbox shows “${TREE_OFFER_SAYS.label}” to them now, and it moves when they press ${TREE_OFFER_SAYS.choices.move}. Nothing was moved.`,
  notMoved: (name: string, why: string | undefined) =>
    `${name} was not moved into the tree of spaces: ${why ?? 'its folder is missing or read-only, or it has no .kehikot yet'}. Nothing was changed.`,
} as const

export interface TreeOfferDeps {
  inbox: Pick<Inbox, 'report' | 'dismiss' | 'undismiss'>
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
    const done = moveTreeNow(project.path, deps.log ?? NO_LOG, 'asked')
    say(project)
    return Promise.resolve(done.outcome === 'moved' ? { ok: true, said: TREE_OFFER_SAYS.moved } : { ok: false, why: `The data was not moved: ${done.why ?? 'it did not read back as it was'}. Nothing changed.` })
  }

  /**
   * An agent's ask at the door (`move_to_tree`): the move Kehikot makes by itself at start, made now; for a
   * `.kehikot` git tracks, the person asked again (the line shown, back from Not now too) and nothing moved. The
   * answer says which, and why a move did not happen.
   */
  function ask(project: Project): { text: string; failed: boolean } {
    if (treeSwitched(project.path)) return { text: TREE_ASK_SAYS.already(project.name), failed: false }
    if (waitsForTreeMove(project.path)) {
      say(project)
      const out = deps.inbox.undismiss(project.id, [{ module: TREE_INBOX_MODULE, id: TREE_OFFER_ID }])
      if (out.changed) deps.changed(project.id, out.rev)
      return { text: TREE_ASK_SAYS.asked(project.name), failed: false }
    }
    const done = moveTreeNow(project.path, deps.log ?? NO_LOG, 'auto')
    say(project)
    return done.outcome === 'moved' || done.outcome === 'already'
      ? { text: TREE_ASK_SAYS.moved(project.name), failed: false }
      : { text: TREE_ASK_SAYS.notMoved(project.name, done.why), failed: true }
  }

  return { say, answer, ask }
}
