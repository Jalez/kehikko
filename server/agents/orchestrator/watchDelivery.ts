import type { DigestFact, OrchestrationEvent } from 'kehikot-module-protocol'
import { pendingFollows } from './runFollow.ts'
import type { ParentRow } from './store.ts'
import type { WakeFold } from './wakeRules.ts'
import type { Looked, WatchDeps } from './watch.ts'

export function readyFollows(deps: Pick<WatchDeps, 'store' | 'inTransit'>, fold: WakeFold, row: ParentRow, self: Looked['to'], events: readonly { event: OrchestrationEvent; fact: DigestFact }[], now: number) {
  const held: string[] = []
  const allPending = self ? pendingFollows(deps.store.db, row.id, self, e => {
    if (e.report && deps.inTransit?.(row.project, self, e.report)) held.push(`follow:${e.start}:${e.event}`)
  }) : []
  const transient = fold.transient(row.id, [
    ...events.filter(e => e.fact.waits === 'permission').map(e => e.event.key),
    ...allPending.filter(e => e.waits === 'permission').map(e => `follow:${e.start}:${e.event}`),
  ], now)
  for (const key of held) transient.add(key)
  const pending = allPending.filter(e => !transient.has(`follow:${e.start}:${e.event}`))
  return { pending, transient }
}

export function parentConversation(deps: Pick<WatchDeps, 'store' | 'orchestration'>, row: ParentRow, forgetBefore: number) {
  const { store } = deps
  store.forgetTold(row.id, forgetBefore)
  const self = deps.orchestration.conversationOf(row)

  /* A conversation new to it hears again what its sub-spaces still wait for. */
  if (self && !store.told(row.id, `conversation:${self.module}:${self.session}`)) {
    store.untell(row.id, store.toldKeys(row.id, 'child-waits:'))
    store.tell(row.id, [`conversation:${self.module}:${self.session}`])
  }
  return self
}
