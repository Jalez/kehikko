import { MY_WORKTREE, WORKTREE_SAYS } from '../../../src/shared/worktreeOnDemand.ts'
import { worktreeSaid } from '../../agents/worktreeOnDemand.ts'
import { doorTool } from '../tool.ts'

/**
 * `my_worktree`: the calling conversation's space's worktree, made the first time it is asked for (worktree on demand,
 * `server/agents/worktreeOnDemand.ts`). A start works in the project folder; a conversation that is about to change
 * files asks here, and is given its space's one folder and branch. Asked again, the same one. Not listed to a
 * conversation that only reads (it changes something).
 */
export const myWorktreeTool = doorTool({
  name: MY_WORKTREE,
  schema: {
    description:
      'Your space’s own worktree: its folder and branch, made now if your space has none yet (that can take a minute). '
      + 'You start in the project folder; call this before you change any file of the project, and only if you will — '
      + 'reading, planning, reviewing and writing through Kehikot’s tools need none, and a space that never changes files '
      + 'never gets one. Then work only in the folder it gives you (change to it, run git there), never in the project '
      + 'folder. Asking again, or another conversation of your space asking, gives the same one. Root is the project itself '
      + 'and has none; neither has a project with no git repository of its own. The person’s limit of folders holds.',
    annotations: { title: 'My space’s worktree', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {} },
  },
  run: async ({ door }) => (door.worktree ? worktreeSaid(await door.worktree.mine(door.here)) : { text: `${WORKTREE_SAYS.failed('this host cannot make worktrees here.')}`, failed: true }),
})
