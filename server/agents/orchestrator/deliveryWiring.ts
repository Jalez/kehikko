import { DECISION_EVENT, STALLED_EVENT } from 'kehikot-module-protocol'

import type { ParentStore } from './store.ts'
import type { Orchestration } from './orchestration.ts'
import type { AgentMessages } from '../../messages/agentMessages.ts'
import type { MessageDeps } from '../../messages/messageAddressing.ts'
import type { Inbox } from '../../inbox/inbox.ts'
import { projectById } from '../../projects/projects.ts'
import { tokensOf } from '../../messages/doorPlaces.ts'
import { deliveryClaims } from '../../messages/deliveryClaims.ts'
import { heldMessages } from '../../messages/heldMessages.ts'
import { questionDelivery } from '../../messages/questionDelivery.ts'
import { endedOf } from '../../messages/endedSessions.ts'
import { readStartsRule } from '../../settings/startsRule.ts'
import { CLEARING_ACTS } from '../../../src/shared/clearing.ts'
import { isAnswered, isDismissed, rowKey, type Entry } from '../../../src/shared/inbox.ts'

/**
 * Whether an open Inbox item of the conversation keeps it from a turn. A turn that stopped without a word is idle, and so
 * is one whose decision was answered and put away or resolved by a later turn. Putting a decision away alone does not answer it.
 */
function holds(entry: Entry, preview: boolean, wentOn: () => boolean): boolean {
  if (entry.state === 'done') return false
  if (entry.state === 'working') return !preview
  if (entry.named?.id === STALLED_EVENT) return entry.question !== undefined
  return !(entry.named?.id === DECISION_EVENT && isDismissed(entry) && (isAnswered(entry) || wentOn()))
}

function batchedRefresh(changed: (project: number) => void) {
  // A single preview can update several reasons. Refresh the page once
  // after the transaction, without knocking on any delivery provider.
  const dirty = new Set<number>()
  return function refresh(project: number) {
    if (dirty.has(project)) return
    dirty.add(project)
    queueMicrotask(() => {
      dirty.delete(project)
      changed(project)
    })
  }
}

export function deliveryWiring(
  orchestratorStore: ParentStore,
  orchestration: Pick<Orchestration, 'conversationOf' | 'withheld'> & { delegating: Pick<Orchestration['delegating'], 'settle'> },
  agentMessages: AgentMessages,
  inbox: Pick<Inbox, 'all' | 'clearedActs'>,
  changed: (project: number) => void,
) {
  const db = orchestratorStore.db
  const refresh = batchedRefresh(changed)
  const delivery = questionDelivery({
    store: orchestratorStore,
    messages: agentMessages,
    changed: refresh,
    recipient(project, parent, to) {
      const token = orchestratorStore.get(parent)?.token
      if (!token || !db.query(`select 1 from door_tokens t join projects p on p.uid=t.project_uid
        where p.id=? and t.token=? and t.module=? and t.session=?`).get(project, token, to.module, to.session)) return 'unavailable'
      if (inbox.all(project).some(e => e.closed === null && e.module === to.module && e.session === to.session &&
          e.named?.id === STALLED_EVENT && e.state !== 'done')) return 'stalled'
    },
    eligible(project, parent, to, m, preview) {
      const row = parent === null ? null : orchestratorStore.get(parent)
      if (
        (parent !== null && !row) ||
        readStartsRule(db) === 'never' ||
        orchestration.withheld(project, to.module, to.session) ||
        orchestration.withheld(project, m.from.module, m.from.session!)
      )
        return 'running or delivery stopped'
      let acts: ReturnType<Inbox['clearedActs']> | undefined
      const blocked = inbox.all(project).find((e) => e.closed === null && e.module === to.module && e.session === to.session && holds(e, preview, () => {
        const act = (acts ??= inbox.clearedActs(project)).get(rowKey(e))
        return act?.act === CLEARING_ACTS.wentOn && act.at >= e.entered
      }))
      if (blocked) return blocked.state === 'working' ? 'parent working' : 'parent waiting for the person'
      if (!row) return true
      /* A question names its conversation, and that conversation asked for it with its own token: the parent's record says
         whether it is the one, not whether the Inbox still shows its last turn. Seen or no longer listed, an idle
         conversation is still there (#1169). A report keeps to a live one: it is no reason for a turn of its own. */
      const at = orchestration.delegating.settle(row)
      if (at.module !== to.module || at.session !== to.session) return 'parent changed'
      const live = m.kind === 'question' ? (at.token ? to : null) : orchestration.conversationOf(at)
      if (live?.module !== to.module || live.session !== to.session) return 'parent unavailable'
      return true
    },
  })
  const heldDesk = heldMessages(agentMessages, (project, module, session) => orchestration.withheld(project, module, session))
  let readyDeliverers = new Set<string>()
  return {
    delivery,
    issuersIn(project: number) {
      const uid = projectById(db, project)?.uid
      return uid ? [...new Set(tokensOf(db, uid).map((one) => one.module))] : []
    },
    providersChanged(providers: readonly { module: string }[], wake: Parameters<typeof delivery.ready>[1]) {
      const ready = new Set(providers.map(provider => provider.module))
      for (const module of ready) if (!readyDeliverers.has(module)) delivery.ready(module, wake)
      readyDeliverers = ready
    },
    options: {
      messages: heldDesk,
      questionStatus: delivery.questionStatus,
      deliveryStatus: delivery.status,
      claims: deliveryClaims({
        db,
        messages: heldDesk,
        changed: refresh,
        eligible: delivery.canClaim,
      }),
      /* Whether a session is in a turn now (#557): the Inbox's latest word on its conversation, the one record of what modules are doing. */
      working: (project, session) => {
        const entry = inbox
          .all(project)
          .filter((one) => one.module === session.module && one.session === session.session && one.closed === null)
          .sort((a, b) => b.entered - a.entered)[0]
        return entry ? entry.state === 'working' : null
      },
      ended: (project, writers) => (writers.length ? endedOf(inbox.all(project), writers) : []),
    } satisfies Partial<MessageDeps>,
  }
}
