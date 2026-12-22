import type { Database } from 'bun:sqlite'

import type { SessionKey } from './agentMessages.ts'

/**
 * Take back a message the host sent to ONE session, while that session has not been handed it (the person's Cancel of
 * a Plan sub-spaces request, `server/agents/orchestrator/planning.ts`). Handed means the session's cursor went past it
 * (`AgentMessages.shown`, #557): only a delivery or a read moves it. The check and the delete are one statement, so a
 * delivery cannot slip between them: either the row is gone and nobody will be handed it, or it was handed already and
 * stays as it was. Answers whether it was taken back.
 *
 * Its own file, beside the store of messages (`agentMessages.ts`, whose tables this reads), because that file is at
 * its size limit and taking back is one act of its own.
 */
export function retractUnshown(db: Database, project: number, id: number, to: SessionKey): boolean {
  const gone = db
    .query(
      `delete from agent_messages where project = ? and id = ?
         and not exists (select 1 from agent_delivery_claims where message=agent_messages.id and state!='rejected')
         and not exists (select 1 from agent_message_cursors where project = ? and module = ? and session = ? and last >= ?)`,
    )
    .run(project, id, project, to.module, to.session, id)
  return gone.changes === 1
}
