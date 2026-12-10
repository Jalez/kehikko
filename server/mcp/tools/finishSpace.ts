import { spaceAt, spaceSaid } from 'kehikot-module-protocol'

import { mayFinish } from '../../../src/shared/spaceLifecycle.ts'
import type { Here } from '../../messages/doorPlaces.ts'
import { projectById, type Project } from '../../projects/projects.ts'
import { spaceTree } from '../../projects/spaces.ts'
import type { Door } from '../door.ts'
import { KEHIKKO_PROPERTY } from '../params.ts'
import { kehikkoTool } from '../tool.ts'
import { missingSaid, roster } from '../words.ts'

/**
 * `finish_space`: a conversation finishes its own space, or one under it — a parent's over its own sub-spaces, at any
 * depth — never beyond. Finish is the person's Finish: the same rule (none of its worktrees left: the safe ones are
 * removed, one holding work refuses the finish, `checkoutCare.ts`), then the space folds under Finished in the picker
 * and can be reopened. The space's Inbox says who finished it, with Reopen.
 *
 * `tidy_worktrees`: the same removal for spaces finished before that rule, within the conversation's own subtree.
 */
export const finishSpace = kehikkoTool({
  name: 'finish_space',
  schema: {
    description:
      'Finish a space whose work is done: it folds under Finished in the person’s space picker with its conversations, '
      + 'and the person can reopen it with one press (its Inbox says you finished it, with Reopen). path: the space’s path of '
      + 'ids (read_canvas prints them). Only your own space or a space under it — a parent’s conversation over its own '
      + 'sub-spaces, at any depth — never a sibling, your parent or another branch; the root space is not finished. A space '
      + 'is finished only with none of its worktrees left, its sub-spaces’ included: each one with nothing uncommitted and '
      + 'every commit merged is removed with its local branch, and while any holds uncommitted or unmerged work, or has an '
      + 'open pull request, nothing is finished and the answer lists each (folder, branch, why). Deal with those, then call '
      + 'it again. Pass project for a space of another project you belong to.',
    annotations: { title: 'Finish a space', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        ...KEHIKKO_PROPERTY,
        path: { type: 'array', items: { type: 'string' }, description: 'The space’s path of ids from the top, e.g. ["auth", "login"].' },
      },
      required: ['path'],
    },
  },
  run: ({ door, canvas }, args) => finishSpaceAt(canvas.project, args, door),
})

type Failed = { text: string; failed: true }

/** The project asked about, or why there is none. */
function projectIn(projectId: number | null, door: Door): Project | Failed {
  const project = projectId === null ? null : projectById(door.db, projectId)
  if (!project) return { text: `This kehikko is in no project, so it has no spaces. Pass project (a project’s folder, name or id).\n\n${roster(door.db)}`, failed: true }
  if (project.missing) return { text: missingSaid(project), failed: true }
  return project
}

/** The conversation's place in the project: whose spaces it acts on. */
function hereIn(project: Project, door: Door, what: string): Here | Failed {
  const here = door.here && door.here.project.id === project.id ? door.here : null
  if (here) return here
  return {
    text: `Nothing was ${what}: this conversation belongs to no place in ${project.name}, so it is no space’s. Only a space’s own conversation, or its parent’s, does this. my_place says where you are.`,
    failed: true,
  }
}

export async function finishSpaceAt(projectId: number | null, args: Record<string, unknown>, door: Door): Promise<{ text: string; failed: boolean }> {
  const project = projectIn(projectId, door)
  if ('failed' in project) return project
  const path = Array.isArray(args.path) && args.path.every((one) => typeof one === 'string') ? (args.path as string[]) : null
  if (!path) return { text: 'finish_space needs path: the space’s path of ids, e.g. ["auth", "login"].', failed: true }
  if (!path.length) return { text: 'Root, the project’s own space, is not finished. Name one of its spaces.', failed: true }
  const node = spaceAt(spaceTree(project.path), path)
  if (!node) return { text: `There is no space ${path.join('/')} in ${project.name}. read_canvas prints the paths.`, failed: true }
  /* Whose it is to finish: the conversation's own space and what is under it, as its place says. */
  const here = hereIn(project, door, 'finished')
  if ('failed' in here) return here
  const mine = here.space ?? []
  if (!mayFinish(mine, path)) {
    return {
      text: `Nothing was finished: ${spaceSaid(node)} is not your space or under it (you are in ${mine.length ? mine.join('/') : 'Root'}). Ask its own conversation, its parent’s, or the person.`,
      failed: true,
    }
  }
  if (!door.finishSpace) return { text: 'Nothing was finished: this host cannot finish spaces here.', failed: true }
  const done = await door.finishSpace(project.id, path, here.module)
  if (!done.ok) return { text: `Nothing was finished: ${done.why}`, failed: true }
  door.epicsChanged(project.id)
  return {
    text: `Finished ${spaceSaid(node)} (${path.join('/')}): it is under Finished in the space picker, and its Inbox tells the person, with Reopen.${done.said.length ? ` ${done.said.join(' ')}` : ''}`,
    failed: false,
  }
}

export const tidyWorktrees = kehikkoTool({
  name: 'tidy_worktrees',
  schema: {
    description:
      'Remove the worktrees left by spaces that were finished already: those of the finished spaces at or under your own '
      + 'space (all of them at Root), at any depth. Each one with nothing uncommitted and every commit merged (on the default '
      + 'branch, or its pull request merged at that commit) is removed with its local branch; every other one is kept, and the '
      + 'answer lists each (folder, branch, why). The person’s Inbox gets the same report. Nothing else is touched. Pass project '
      + 'for another project you belong to.',
    annotations: { title: 'Tidy finished spaces’ worktrees', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: { ...KEHIKKO_PROPERTY } },
  },
  run: ({ door, canvas }) => tidyWorktreesAt(canvas.project, door),
})

export async function tidyWorktreesAt(projectId: number | null, door: Door): Promise<{ text: string; failed: boolean }> {
  const project = projectIn(projectId, door)
  if ('failed' in project) return project
  const here = hereIn(project, door, 'removed')
  if ('failed' in here) return here
  if (!door.tidyWorktrees) return { text: 'Nothing was removed: this host cannot tidy worktrees here.', failed: true }
  const done = await door.tidyWorktrees(project.id, here.space ?? [])
  return done.ok ? { text: done.said.join(' '), failed: false } : { text: `Nothing was removed: ${done.why}`, failed: true }
}
