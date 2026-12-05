import type { Database } from 'bun:sqlite'
import { taskDraftSchema, type TaskDraft } from 'kehikot-module-protocol'

/**
 * A conversation that only reads (protocol 2.126.0, `agent.tasks.start { prepare: true, draft? }`), as THIS host's own
 * record of the start says (`agent_starts.prepare`, `.draft`): the row the place token was bound to, a token it was seen
 * with (`agent_start_names`), or — when the token's own module says which conversation it is — the row whose conversation
 * that is. Never what a module's record or a call says. What every door is told of the caller (`DoorPlace.prepare` and
 * `.draft` at `/host/place`), what the module doors this host proxies list and refuse (`moduleProxy.ts`), and what the
 * host's own door does the same with (`mcp/mcp.ts`).
 */
export interface Preparing {
  prepare: true
  draft: TaskDraft | null
}

/** The start a place token's conversation is, when it only reads; null for any other, and for a token nothing here names. */
export function prepareOfToken(db: Database, here: { token: string | null; module: string | null; conversation: string | null; project?: { id: number } | null }): Preparing | null {
  if (!here.token) return null
  type Row = { draft: string | null; project: number }
  try {
    const byToken = db
      .query<Row, { $token: string }>(
        `select draft, project from agent_starts where prepare = 1 and outcome != 'failed'
         and (token = $token or id in (select start from agent_start_names where name = $token)) order by id desc limit 1`,
      )
      .get({ $token: here.token })
    const row =
      byToken ??
      (here.module && here.conversation
        ? db
            .query<Row, { $agent: string; $conversation: string }>(
              `select draft, project from agent_starts where prepare = 1 and outcome != 'failed'
               and agent = $agent and (conversation = $conversation or handle = $conversation) order by id desc limit 1`,
            )
            .get({ $agent: here.module, $conversation: here.conversation })
        : null)
    if (!row || (here.project && row.project !== here.project.id)) return null
    return { prepare: true, draft: draftIn(row.draft) }
  } catch {
    /* A database that has never had a start (no `agent_starts`, or no `prepare` column yet) names none. */
    return null
  }
}

/** Whether any start that only reads is on record: the doors ask about a caller only then. */
export function anyPreparing(db: Database): boolean {
  try {
    return db.query<{ n: number }, []>("select count(*) as n from agent_starts where prepare = 1 and outcome != 'failed'").get()!.n > 0
  } catch {
    return false
  }
}

function draftIn(text: string | null): TaskDraft | null {
  if (!text) return null
  try {
    const read = taskDraftSchema.safeParse(JSON.parse(text))
    return read.success ? read.data : null
  } catch {
    return null
  }
}
