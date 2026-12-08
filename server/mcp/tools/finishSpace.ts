import { spaceAt, spaceSaid } from 'kehikot-module-protocol'

import { mayFinish } from '../../../src/shared/spaceLifecycle.ts'
import { projectById } from '../../projects/projects.ts'
import { spaceTree } from '../../projects/spaces.ts'
import type { Door } from '../door.ts'
import { KEHIKKO_PROPERTY } from '../params.ts'
import { kehikkoTool } from '../tool.ts'
import { missingSaid, roster } from '../words.ts'

/**
 * `finish_space`: a conversation finishes its own space, or one under it — a parent's over its own sub-spaces, at any
 * depth — never beyond. Finish is the person's Finish: the space folds under Finished in the picker and can be reopened.
 * Nothing is removed on its word: the keeper is not asked, and a worktree goes only by its own rule for merged work
 * (`finishBy` in `checkoutCare.ts`). The space's Inbox says who finished it, with Reopen.
 */
export const finishSpace = kehikkoTool({
  name: 'finish_space',
  schema: {
    description:
      'Finish a space whose work is done: it folds under Finished in the person’s space picker with its conversations, '
      + 'and the person can reopen it with one press (its Inbox says you finished it, with Reopen). path: the space’s path of '
      + 'ids (read_canvas prints them). Only your own space or a space under it — a parent’s conversation over its own '
      + 'sub-spaces, at any depth — never a sibling, your parent or another branch; the root space is not finished. Nothing '
      + 'is removed on your word: its worktree stays until its work is merged and nothing is left in it, and then the '
      + 'module that keeps worktrees removes it by itself. Pass project for a space of another project you belong to.',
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

export function finishSpaceAt(projectId: number | null, args: Record<string, unknown>, door: Door): { text: string; failed: boolean } {
  const project = projectId === null ? null : projectById(door.db, projectId)
  if (!project) return { text: `This kehikko is in no project, so it has no spaces. Pass project (a project’s folder, name or id).\n\n${roster(door.db)}`, failed: true }
  if (project.missing) return { text: missingSaid(project), failed: true }
  const path = Array.isArray(args.path) && args.path.every((one) => typeof one === 'string') ? (args.path as string[]) : null
  if (!path) return { text: 'finish_space needs path: the space’s path of ids, e.g. ["auth", "login"].', failed: true }
  if (!path.length) return { text: 'Root, the project’s own space, is not finished. Name one of its spaces.', failed: true }
  const tree = spaceTree(project.path)
  const node = spaceAt(tree, path)
  if (!node) return { text: `There is no space ${path.join('/')} in ${project.name}. read_canvas prints the paths.`, failed: true }
  /* Whose it is to finish: the conversation's own space and what is under it, as its place says. */
  const here = door.here && door.here.project.id === project.id ? door.here : null
  if (!here) {
    return {
      text: `Nothing was finished: this conversation belongs to no place in ${project.name}, so it is no space’s. Only a space’s own conversation, or its parent’s, finishes it. my_place says where you are.`,
      failed: true,
    }
  }
  const mine = here.space ?? []
  if (!mayFinish(mine, path)) {
    return {
      text: `Nothing was finished: ${spaceSaid(node)} is not your space or under it (you are in ${mine.length ? mine.join('/') : 'Root'}). Ask its own conversation, its parent’s, or the person.`,
      failed: true,
    }
  }
  if (!door.finishSpace) return { text: 'Nothing was finished: this host cannot finish spaces here.', failed: true }
  const done = door.finishSpace(project.id, path, here.module)
  if (!done.ok) return { text: `Nothing was finished: ${done.why}`, failed: true }
  door.epicsChanged(project.id)
  return {
    text: `Finished ${spaceSaid(node)} (${path.join('/')}): it is under Finished in the space picker, and its Inbox tells the person, with Reopen.${done.said.length ? ` ${done.said.join(' ')}` : ''}`,
    failed: false,
  }
}
