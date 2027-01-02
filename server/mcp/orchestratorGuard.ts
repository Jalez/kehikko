import type { Database } from 'bun:sqlite'

import type { ParentCaller as Caller } from '../../src/shared/orchestrator.ts'
import { listCanvases } from '../projects/canvases.ts'
import { TOOL_NAMES, type ToolName } from './names.ts'
import { listProjects } from '../projects/projects.ts'

/**
 * What a run a parent space started may do at the host's door (protocol 2.128.0, the never-list): ONE guard, in door
 * dispatch (`call` in `mcp.ts`), reading ONE table that classifies every tool the door has. A tool missing from the
 * table does not typecheck, and `assertEveryToolIsClassified` below throws at load on a name in `names.ts` the table does
 * not classify (or a name it classifies that the door does not have). That `call` asks the guard before any tool runs
 * is held by `dev/security-checks.ts`.
 *
 * Who it holds:
 *  - a run of a parent's tree (`tree`), at any depth: work a parent started, which nobody typed. Held to the table.
 *  - a parent's own conversation (`parent`): one the person talks to. Its parent powers are ADDED and nothing ordinary
 *    is taken from it, so the table does not hold it. While the person has stopped its running of its sub-spaces, its
 *    parent tools refuse (`Orchestration`), and its ordinary tools still answer.
 *  - anyone else: untouched.
 *
 * The table:
 *  - `allowed`: a run of a tree calls it as any conversation does.
 *  - `pinned`: allowed in its own project only: a `project` or a `kehikko` naming another project is refused.
 *  - `refused`: never, whatever the person set — the never-list, said in words.
 *
 * `acts`: the tool changes something. While the person has stopped its parent, every acting call of a run of its tree
 * is refused, so the halt holds even where a program cannot stop; reading still answers.
 *
 * Whether a call of a parent's own conversation was typed by the person or woken by its sub-spaces' news cannot be
 * told at this door (a wake is a message like any other), so the table is not applied to it on a guess.
 *
 * The rest of "never" is held elsewhere, and said here so it is read in one place:
 *  - a program's permission request: no door tool answers one, delivery never types into a question (`deliveryFor`),
 *    and a start never passes a flag that skips permissions;
 *  - the person's limits and switches: page-only routes (`ORCHESTRATOR_ROUTES`), which no tool reaches;
 *  - the Inbox: no tool dismisses another's item;
 *  - what a program does in its own shell (a merge with `gh`, mail) is held by that program's permission prompts,
 *    which only the person answers. The host cannot see it, and the setting's text says so.
 */

export type ToolClass =
  | { kind: 'allowed'; acts: boolean }
  | { kind: 'pinned'; acts: boolean; refuse?: (args: Record<string, unknown>) => string | null }
  | { kind: 'refused'; acts: true; why: string }

const NEVER = {
  settings: 'changes a setting of the person’s',
  delete: 'deletes',
} as const

const neverSaid = (tool: string, what: string): string => `Work a space started never ${what}: ${tool} is refused for it, whatever the person set. Ask the person, or your parent space’s conversation.`

export const ORCHESTRATOR_TOOLS: Record<ToolName, ToolClass> = {
  read_canvas: { kind: 'pinned', acts: false },
  select_modules: { kind: 'pinned', acts: true },
  place_modules: { kind: 'pinned', acts: true },
  create_epic: { kind: 'pinned', acts: true },
  /* It sets the whole list of an epic's parts, so it can remove one: deleting is the person's. */
  set_parts: { kind: 'refused', acts: true, why: neverSaid('set_parts', `${NEVER.delete} anything, and set_parts can remove parts; edit_space creates, renames and moves spaces`) },
  edit_space: {
    kind: 'pinned',
    acts: true,
    refuse: (args) => (args.remove !== undefined ? neverSaid('edit_space remove', `${NEVER.delete} anything`) : null),
  },
  /* A link an agent made is its own to take back; the person's is never removed (`spaceLinkOwnerRefusal`). */
  link_spaces: { kind: 'pinned', acts: true },
  /* It tells the spaces its own edit_space edits changed: in its own project, like those edits. */
  reorganization_complete: { kind: 'pinned', acts: true },
  /*
   * Its own space and under it only (`finish_space` holds that for everyone). The worktrees it removes are only those
   * whose work is merged and nothing is left in (`finishWorktrees.ts`): no work is lost, so it is not deleting.
   */
  finish_space: { kind: 'pinned', acts: true },
  /* The same removal, for its own subtree's spaces finished before that rule. */
  tidy_worktrees: { kind: 'pinned', acts: true },
  /* Its own space's worktree, in its own project (it names none): made once, through the one maker and its limits. */
  my_worktree: { kind: 'allowed', acts: true },
  mark_disposition: { kind: 'refused', acts: true, why: neverSaid('mark_disposition', 'marks why a ref closed: that is the person’s word') },
  read_tracker: { kind: 'pinned', acts: false },
  set_tracker_source: { kind: 'refused', acts: true, why: neverSaid('set_tracker_source', NEVER.settings) },
  read_connections: { kind: 'allowed', acts: false },
  set_connection_route: { kind: 'refused', acts: true, why: neverSaid('set_connection_route', NEVER.settings) },
  connect_app: { kind: 'refused', acts: true, why: neverSaid('connect_app', NEVER.settings) },
  module_versions: { kind: 'pinned', acts: false },
  pin_version: { kind: 'refused', acts: true, why: neverSaid('pin_version', NEVER.settings) },
  fold_modules: { kind: 'pinned', acts: true },
  arrange_modules: { kind: 'pinned', acts: true },
  press_item: { kind: 'pinned', acts: true },
  reload_container: { kind: 'pinned', acts: true },
  /* Its ask goes to its own project's Inbox; the person's rule for the module holds for every conversation. */
  restart_module: { kind: 'pinned', acts: true },
  /* On the person's word only, and nobody typed what a run of a tree does: it deletes, so never. */
  uninstall_module: { kind: 'refused', acts: true, why: neverSaid('uninstall_module', `${NEVER.delete} anything, and uninstall_module takes a module off this computer`) },
  jump: { kind: 'pinned', acts: true },
  offer_jump: { kind: 'pinned', acts: true },
  read_unadopted: { kind: 'pinned', acts: false },
  adopt_item: { kind: 'pinned', acts: true },
  open_address: { kind: 'pinned', acts: true },
  read_inbox: { kind: 'pinned', acts: false },
  ask_tracker_decision: { kind: 'pinned', acts: true },
  my_place: { kind: 'allowed', acts: false },
  set_my_place: { kind: 'pinned', acts: true },
  storage: { kind: 'allowed', acts: false },
  /* Its own project only; a .kehikot git tracks is asked of the person, never moved. */
  move_to_tree: { kind: 'pinned', acts: true },
  read_logs: { kind: 'allowed', acts: false },
  record_performance: { kind: 'allowed', acts: false },
  module_settings: { kind: 'allowed', acts: false },
  kehikko_skills: { kind: 'pinned', acts: false },
  create_kehikko: { kind: 'pinned', acts: true },
  read_kehikot: { kind: 'pinned', acts: false },
  /* Only a parent's own conversation renames or removes one (`kehikot.ts`): a run of a tree is refused there. */
  edit_kehikko: { kind: 'pinned', acts: true },
  /* To agent sessions of its own project only: a message to a person is no tool of this door's. */
  send_message: { kind: 'pinned', acts: true },
  read_messages: { kind: 'allowed', acts: false },
  post_notice: { kind: 'pinned', acts: true },
  end_notice: { kind: 'pinned', acts: true },
  read_notices: { kind: 'pinned', acts: false },
  /* The Inbox: only its own items closed, or a clearing proposed for the person to press; nobody's else dismissed. */
  close_my_items: { kind: 'allowed', acts: true },
  propose_clearing: { kind: 'allowed', acts: true },
  start_in_space: { kind: 'allowed', acts: true },
  watch: { kind: 'allowed', acts: true },
  read_orchestration: { kind: 'allowed', acts: false },
  /* A parent's own act on a run it started that is done (#737); refused while the person has stopped it. */
  close_run: { kind: 'allowed', acts: true },
  /* A parent's own act on a start it queued (#744); refused while the person has stopped the space above it. */
  follow_run: { kind: 'allowed', acts: true },
  cancel_start: { kind: 'allowed', acts: true },
  /* A parent's own act on a session of its subtree (#817): the tool holds it to that subtree and its own project. */
  move_session: { kind: 'allowed', acts: true },
}

/** Whether an argument names a project other than this one: by `project`, or by a kehikko of another project. */
function elsewhere(db: Database, project: number, args: Record<string, unknown>): boolean {
  if (args.project !== undefined && args.project !== null) {
    /* Read only: a folder this host does not know is another project, and is never added here. */
    const asked = String(args.project).trim().replace(/\/+$/, '')
    const own = listProjects(db).find((one) => one.id === project)
    const named = !own ? false : [own.uid, own.path.replace(/\/+$/, ''), own.name, String(own.id)].some((one) => one !== null && one.toLowerCase() === asked.toLowerCase())
    if (!named) return true
  }
  if (args.kehikko !== undefined && args.kehikko !== null) {
    const id = typeof args.kehikko === 'number' ? args.kehikko : Number(args.kehikko)
    const canvas = Number.isInteger(id) ? listCanvases(db).find((one) => one.id === id) : undefined
    if (canvas && canvas.project !== project) return true
  }
  return false
}

/**
 * Every tool of the door is classified, and nothing else is: checked at load, so a host whose table missed a tool
 * never starts. The type says the same, but a cast or an `as` can hide it; this cannot.
 */
function assertEveryToolIsClassified(table: Readonly<Record<string, ToolClass | undefined>> = ORCHESTRATOR_TOOLS): void {
  const kinds = new Set(['allowed', 'pinned', 'refused'])
  const unclassified = TOOL_NAMES.filter((name) => !Object.hasOwn(table, name) || !kinds.has(table[name]?.kind ?? ''))
  const strange = Object.keys(table).filter((name) => !(TOOL_NAMES as readonly string[]).includes(name))
  if (unclassified.length || strange.length) {
    throw new Error(
      [
        unclassified.length ? `the door's tools ${unclassified.join(', ')} are not classified in ORCHESTRATOR_TOOLS: a run a parent space started would call them unheld.` : '',
        strange.length ? `ORCHESTRATOR_TOOLS classifies ${strange.join(', ')}, which the door does not have.` : '',
        'Give each tool in server/mcp/names.ts a kind (allowed, pinned or refused) in server/mcp/orchestratorGuard.ts.',
      ]
        .filter(Boolean)
        .join(' '),
    )
  }
}
assertEveryToolIsClassified()

export const GUARD_SAYS = {
  held: (tool: string) => `The person stopped the space that started this work, and ${tool} changes something: nothing it started asks is done until they resume it. Reading still answers.`,
  elsewhere: (tool: string) => `Work a space started acts in its own project only: ${tool} named another project. Nothing was done.`,
} as const

/**
 * The guard: why this call is refused for this caller, in words, or null to go on. Only a run of a parent's tree is
 * held; a parent's own conversation and anyone else go on untouched.
 */
export function orchestratorGuard(db: Database, name: ToolName, args: Record<string, unknown>, caller: Caller): string | null {
  if (caller.role !== 'tree') return null
  const rule = ORCHESTRATOR_TOOLS[name]
  if (caller.held && rule.acts) return GUARD_SAYS.held(name)
  if (rule.kind === 'refused') return rule.why
  if (rule.kind === 'pinned') {
    if (elsewhere(db, caller.project, args)) return GUARD_SAYS.elsewhere(name)
    return rule.refuse?.(args) ?? null
  }
  return null
}
