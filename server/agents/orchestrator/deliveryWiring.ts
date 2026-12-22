import type { ParentStore } from './store.ts'
import type { Orchestration } from './orchestration.ts'
import type { AgentMessages } from '../../messages/agentMessages.ts'
import type { MessageDeps } from '../../messages/messageAddressing.ts'
import type { Inbox } from '../../inbox/inbox.ts'
import { deliveryClaims } from '../../messages/deliveryClaims.ts'
import { heldMessages } from '../../messages/heldMessages.ts'
import { questionDelivery } from '../../messages/questionDelivery.ts'
import { endedOf } from '../../messages/endedSessions.ts'
import { readStartsRule } from '../../settings/startsRule.ts'

export function deliveryWiring(
  orchestratorStore: ParentStore,
  orchestration: Pick<Orchestration, 'conversationOf' | 'withheld'>,
  agentMessages: AgentMessages,
  inbox: Pick<Inbox, 'all'>,
  changed: (project: number) => void,
) {
  const db = orchestratorStore.db
  // A single preview can update several reasons. Refresh the page once
  // after the transaction, without knocking on any delivery provider.
  const dirty = new Set<number>()
  function refresh(project: number) {
    if (dirty.has(project)) return
    dirty.add(project)
    queueMicrotask(() => {
      dirty.delete(project)
      changed(project)
    })
  }
  const delivery = questionDelivery({
    store: orchestratorStore,
    messages: agentMessages,
    changed: refresh,
    eligible(project, parent, to, m, preview) {
      const row = orchestratorStore.get(parent)
      if (
        !row ||
        readStartsRule(db) === 'never' ||
        orchestration.withheld(project, to.module, to.session) ||
        orchestration.withheld(project, m.from.module, m.from.session!)
      )
        return 'running or delivery stopped'
      const live = orchestration.conversationOf(row)
      if (live?.module !== to.module || live.session !== to.session) return 'parent unavailable'
      const blocked = inbox
        .all(project)
        .find((e) => e.closed === null && e.module === to.module && e.session === to.session && e.state !== 'done' && !(preview && e.state === 'working'))
      if (blocked) return blocked.state === 'working' ? 'parent working' : 'parent waiting for the person'
      return true
    },
  })
  const heldDesk = heldMessages(agentMessages, (project, module, session) => orchestration.withheld(project, module, session))
  return {
    delivery,
    options: {
      messages: heldDesk,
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
