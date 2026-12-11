import { AGENT_TASK_BRIEF_MAX } from 'kehikot-module-protocol'

/**
 * Worktree on demand: the words of it, one wording for the start's brief, its Inbox line and the door's answer.
 *
 * A start works in the project folder (the protocol's start with no `folder`). Its space's worktree is made the first
 * time its conversation asks for it with `my_worktree`, through the one maker (`StepFolders.makeIn`); a space that only
 * reads, plans or writes through Kehikot never has one. The same for every agent program: the ask is a door tool,
 * which every agent module's conversations have.
 */

/** The door tool that hands a conversation its space's worktree. */
export const MY_WORKTREE = 'my_worktree'

export const WORKTREE_SAYS = {
  /** Said after the brief of a start in a space (never Root, never one that only reads). */
  brief: `Where you work: you start in the project folder. Your space has a worktree of its own, on its own branch, made the first time you ask for it: call ${MY_WORKTREE} before you change any file of the project, and only if you will. Reading, planning, reviewing and writing through Kehikot’s tools need none. Once you have it, work only in the folder it gives you, never in the project folder.`,
  /** Where a start works, kept with it once its space was had. */
  works: (space: readonly string[]): string =>
    space.length === 0
      ? 'It works in the project folder: Root is the project itself.'
      : `It works in the project folder. Its space’s worktree is made the first time it asks for one (${MY_WORKTREE}), to change files; never before.`,
  root: 'Root is the project itself: it has no worktree, and work there is done in the project folder.',
  noRepository: 'This project has no git repository of its own in its folder, so its spaces have no worktree: work in the project folder.',
  nowhere: 'No worktree was made: this conversation belongs to no place in a project. my_place says where you are; set_my_place names a place for a conversation that has none.',
  failed: (why: string): string => `No worktree was made: ${why}`,
  had: (folder: string, branch: string, made: boolean): string =>
    `${made ? 'Made your space’s worktree' : 'Your space’s worktree is there already'}: ${folder}, on the branch ${branch}. Work only in that folder (change to it before you edit, run git there), never in the project folder. Asking again gives you the same one.`,
} as const

/** A start's brief with where it works said after it, within what a brief may hold. Root has no worktree to ask for. */
export function briefOnDemand(brief: string, space: readonly string[]): string {
  if (space.length === 0) return brief
  const said = `\n\n${WORKTREE_SAYS.brief}`
  /* A brief that leaves no room (`agentTaskStartParams` holds at most AGENT_TASK_BRIEF_MAX) is sent as it was. */
  return brief.length + said.length > AGENT_TASK_BRIEF_MAX ? brief : `${brief}${said}`
}

/** What an ask had: the worktree (made now, or kept), none for Root or a project with no repository, or why not. */
export type WorktreeHad =
  | { outcome: 'made' | 'kept'; folder: string; branch: string; space: string[] }
  | { outcome: 'none'; why: string }
  | { outcome: 'failed'; why: string }

/** The door's answer, in words: the folder and branch, or why there is none (not a refusal), or why not (a refusal). */
export function worktreeSaid(had: WorktreeHad): { text: string; failed: boolean } {
  if (had.outcome === 'failed') return { text: had.why, failed: true }
  if (had.outcome === 'none') return { text: had.why, failed: false }
  return { text: WORKTREE_SAYS.had(had.folder, had.branch, had.outcome === 'made'), failed: false }
}
