import { KEHIKKO_PROPERTY } from '../params.ts'
import { doorTool } from '../tool.ts'
import { projectArg } from '../where.ts'

/**
 * `move_to_tree`: a project still in the layout from before the tree of spaces, moved now or offered to the person
 * (`ask` in `server/inbox/treeOffer.ts`). Kehikot moves every project by itself at start and when one is added; a
 * module that meets one not moved (Journeys keeps one journey per epic there) names this tool, so an agent has a way
 * to have it done, or to learn why it was not, instead of waiting for a restart. A `.kehikot` git tracks is never
 * moved here: the person's Inbox line is shown to them again and the move waits for their press. `project` is read
 * as every tool of the door reads it (`projectArg`, #556).
 */
export const moveToTree = doorTool({
  name: 'move_to_tree',
  schema: {
    description:
      'Move a project’s .kehikot data into the tree of spaces, where every module keeps its data per space at any '
      + 'depth. Kehikot does this by itself when it starts and when a project is added; use this when a module says a '
      + 'project is still in the layout from before (for example, a sub-space can have no journey of its own there). A '
      + 'project whose .kehikot git tracks is never moved for the person: its Inbox line “Move this project’s data '
      + 'into the tree of spaces” is shown to them again, and it moves when they press Move it. The answer says what '
      + 'happened, and why when nothing moved. Nothing is deleted: the old folders are kept as they were.',
    annotations: { title: 'Move a project to the tree of spaces', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: { project: KEHIKKO_PROPERTY.project },
      required: [],
    },
  },
  /* About a project, so it names no kehikko. */
  run({ door }, args) {
    if (!door.moveToTree) return { text: 'This host does not move projects to the tree of spaces. Nothing was moved.', failed: true }
    const named = projectArg(door, args)
    if (!named.ok) return { text: named.why, failed: true }
    const project = named.project ?? door.here?.project ?? null
    if (!project) return { text: 'This conversation has no project: name one with project (its folder, name or id). Nothing was moved.', failed: true }
    const answer = door.moveToTree(project)
    return named.added ? { ...answer, text: `${named.added} ${answer.text}` } : answer
  },
})
