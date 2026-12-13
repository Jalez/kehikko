import { spaceNamed, spaceArgOf } from '../../../src/shared/spaceAddress.ts'
import { REFILE_WAYS } from '../../../src/shared/refile.ts'
import { spaceTreeView } from '../../projects/spaces.ts'
import type { Answer, Door } from '../door.ts'
import { doorTool } from '../tool.ts'

/**
 * `move_session` (Jalez/kehikko#817): a parent space's conversation files a session of its subtree under another space
 * of its subtree — one that started in the wrong space, or whose work moved. The session's module keeps the record and
 * is asked to move it (`Refiles.move`, `server/agents/refile.ts`); the rule is `refileRefusal` (`src/shared/refile.ts`):
 * strictly below the caller's space on both ends, in its own project. Who is a parent is `Orchestration.who`, as for
 * `start_in_space`. A session moves itself with `set_my_place`; the person with "Move to space…".
 */
export const moveSessionTool = doorTool({
  name: 'move_session',
  schema: {
    description:
      'For the conversation of a space with sub-spaces (or of the project itself, the root space): file an agent session '
      + 'that is in YOUR subtree under another space of your subtree, when it was started in the wrong space or its work '
      + 'moved. module and session are as read_orchestration and my_place list a live conversation ("… <session> (module '
      + '<id>)"); space is where it goes. The module that runs it moves its record; its runs, Inbox items and parent’s news '
      + 'follow. Refused outside your subtree, in another project, and for a space the project does not have. A session '
      + 'moves itself with set_my_place; the person moves one from the Container menu of the module that runs it.',
    annotations: { title: 'Move a session to another space', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        module: { type: 'string', description: 'The id of the module that runs the session, as read_orchestration lists it.' },
        session: { type: 'string', description: 'The session’s id, as read_orchestration lists it.' },
        space: {
          type: ['array', 'string'],
          items: { type: 'string' },
          description: 'Where it goes: a space below yours, by its path of ids (["auth", "login"] or "auth/login") or one id. read_canvas prints them.',
        },
      },
      required: ['module', 'session', 'space'],
    },
  },
  run: ({ door }, args) => moveSession(door, args),
})

async function moveSession(door: Door, args: Record<string, unknown>): Promise<Answer> {
  const refuse = (why: string): Answer => ({ text: `${why} Nothing was moved.`, failed: true })
  if (!door.refile || !door.orchestration) return refuse('Sessions cannot be moved on this host.')
  const caller = door.orchestration.who(door.here)
  if (caller.role !== 'parent' || !door.here) {
    return refuse(`Only the conversation of a space with sub-spaces moves a session of its subtree; my_place says whether this one is. ${REFILE_WAYS}`)
  }
  const project = door.here.project
  const module = typeof args.module === 'string' ? args.module.trim() : ''
  const session = typeof args.session === 'string' ? args.session.trim() : ''
  if (!module || !session) return refuse('move_session needs module and session, as read_orchestration lists a live conversation.')
  const asked = spaceArgOf(args)
  if (!asked) return refuse('space is a path of ids ("auth/login" or ["auth", "login"]) or one id, as read_canvas prints them.')
  const found = spaceNamed(spaceTreeView(project.path), asked)
  if (!found.ok) return refuse(`${found.why} read_canvas prints the spaces.`)
  const moved = await door.refile.move({ project, module, session, to: found.ids, who: { by: 'parent', space: caller.space } })
  return moved.ok ? { text: `Moved. ${moved.said}`, failed: false } : refuse(moved.why)
}
