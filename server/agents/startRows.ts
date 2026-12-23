import { taskDraftSchema, taskStepSchema, type ConversationPlace, type TaskDraft, type TaskStep } from 'kehikot-module-protocol'

/**
 * `making`: a start for a step whose space and worktree are being made, with nothing sent yet (`stepFolders.ts`).
 * Counted as at work, like `starting`. A host that stopped while making leaves it so: the next one to open the
 * database ends it as failed (`AgentStarts` constructor), since nothing was sent, while a making by a host that is
 * alive is left alone.
 */
export type StartOutcome = 'making' | 'starting' | 'accepted' | 'started' | 'failed' | 'unknown'

export interface StartRow {
  id: number
  project: number
  /** The module that asked. */
  module: string
  /** The conversation it asked for, by the module that runs it and its id there; null when the person pressed. */
  asker: { module: string; session: string } | null
  agent: { module: string; name: string }
  title: string
  place: ConversationPlace | null
  folder: string
  /** What `start` answered: what the module reports by. */
  handle: string | null
  /** The conversation's own id, once its module said it. */
  conversation: string | null
  /** The place token the conversation was seen with. */
  token: string | null
  outcome: StartOutcome
  why: string
  at: number
  /** The step of a plan it was started for (protocol 2.117.0); null for none. */
  step: TaskStep | null
  /** It only reads (protocol 2.126.0, `agent.tasks.start { prepare: true }`). */
  prepare: boolean
  /** The draft it prepares, when it was started for one (protocol 2.126.0); null for none. */
  draft: TaskDraft | null
  /** The space made for that step, by its path of ids, once it was had. */
  space: string[] | null
  /** The `space_checkouts` row of that space's worktree, once it was had; null for none (or no step). */
  checkout: number | null
  /** Where it works, in words, once that is known (`WORKTREE_SAYS.works`); '' before its space is had. */
  works: string
  /**
   * The parent space whose tree it is in (protocol 2.128.0): the `space_parents` row of the parent that asked for it,
   * or whose run asked for it; null for every other start. Counted against the person's limits for parents, under the
   * topmost running parent above its space (`underParents`), and against nobody else's.
   */
  parent: number | null
  /** How deep in that tree: 1 for what the parent's conversation asked for itself. 0 outside a tree. */
  depth: number
  /** When the person stopped its parent while this run may have been at work; null otherwise. */
  stopped: number | null
  /** What its module said to that Stop, in words (host slice H3): stopped, or why it could not be and is held instead; '' before. */
  stopSaid: string
  /** Its agent's usage limit ended it (`orchestrator/outOfUsage.ts`): having done nothing, or after it worked (or that cannot be known). */
  outOfUsage?: 'nothing' | 'worked'
  /** It is known to have done something. */
  worked?: boolean
}

export interface Row {
  id: number
  project: number
  module: string
  asker_module: string | null
  asker_session: string | null
  agent: string
  agent_name: string
  title: string
  same: string
  place: string | null
  folder: string
  handle: string | null
  conversation: string | null
  token: string | null
  outcome: string
  why: string
  at: number
  step: string | null
  prepare: number | null
  draft: string | null
  space: string | null
  checkout: number | null
  works: string | null
  maker: number | null
  tree: number | null
  parent?: number | null
  depth: number | null
  stopped: number | null
  stop_said?: string | null
  out_of_usage?: number | null
  worked?: number | null
}

const OUTCOMES = new Set<string>(['making', 'starting', 'accepted', 'started', 'failed', 'unknown'])

function placeOf(text: string | null): ConversationPlace | null {
  if (!text) return null
  try {
    return JSON.parse(text) as ConversationPlace
  } catch {
    return null
  }
}

function draftOf(text: string | null | undefined): TaskDraft | null {
  if (!text) return null
  try {
    const draft = taskDraftSchema.safeParse(JSON.parse(text))
    return draft.success ? draft.data : null
  } catch {
    return null
  }
}

function stepOf(text: string | null): TaskStep | null {
  if (!text) return null
  try {
    const step = taskStepSchema.safeParse(JSON.parse(text))
    return step.success ? step.data : null
  } catch {
    return null
  }
}

export const read = (row: Row): StartRow => ({
  id: row.id,
  project: row.project,
  module: row.module,
  asker: row.asker_module !== null && row.asker_session !== null ? { module: row.asker_module, session: row.asker_session } : null,
  agent: { module: row.agent, name: row.agent_name },
  title: row.title,
  place: placeOf(row.place),
  folder: row.folder,
  handle: row.handle,
  conversation: row.conversation,
  token: row.token,
  outcome: (OUTCOMES.has(row.outcome) ? row.outcome : 'unknown') as StartOutcome,
  why: row.why,
  at: row.at,
  step: stepOf(row.step),
  prepare: row.prepare === 1,
  draft: draftOf(row.draft),
  space: row.space === null ? null : row.space === '' ? [] : row.space.split('/'),
  checkout: row.checkout,
  works: row.works ?? '',
  parent: row.parent ?? null,
  depth: row.depth ?? 0,
  stopped: row.stopped ?? null,
  stopSaid: row.stop_said ?? '',
  ...(row.out_of_usage ? { outOfUsage: row.out_of_usage === 1 ? ('nothing' as const) : ('worked' as const) } : {}),
  ...(row.worked ? { worked: true } : {}),
})
