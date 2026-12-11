import { ORCHESTRATION } from 'kehikot-module-protocol'

import type { ParentRow, ParentStore, QueuedStart } from './store.ts'

/**
 * `cancel_start` (#744): a parent takes a start it queued out of its queue before it starts. Root queued three starts
 * while the run limit was full, then the person had it do that work another way; when a slot freed, the queued start
 * began on top of the work already under way. Only the parent's OWN queue, by the number `read_orchestration` lists
 * (`queued N`): never a run that started (that is the person's Take back, or `close_run` once it finished), never
 * another parent's. Logged as the parent's act (`cancel`), an item of the person's Inbox with Take back, which puts
 * the start back in the queue where it waits as before. Held by the orchestrator guard like every acting tool.
 */

export const CANCEL_SAYS = {
  how: 'queued is the number of one of your queued starts, as read_orchestration lists it (queued N). Nothing was cancelled.',
  none: (n: number) =>
    `No start of yours waits in your queue as queued ${n}: it may have started already (read_orchestration lists it as a run, which only the person takes back), or been cancelled. Nothing was cancelled.`,
  done: (title: string, where: string) => `Cancelled “${title}” in ${where}: it will not start. The person sees this in their Inbox and may take it back, which puts it back in your queue.`,
  full: `It could not go back in the queue: at most ${ORCHESTRATION.QUEUED} starts wait, and the queue is full.`,
  back: 'It is back in the queue, and starts when a limit frees.',
} as const

const clip = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most - 1)}…`)

/** The parent's cancel of one queued start: taken out, logged with what puts it back. */
export function cancelQueued(store: ParentStore, row: ParentRow, where: (space: readonly string[]) => string, args: Record<string, unknown>): { text: string; failed: boolean } {
  const n = args.queued
  if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) return { text: CANCEL_SAYS.how, failed: true }
  const one = store.queued(row.id).find((queued) => queued.id === n)
  if (!one || !store.dequeue(row.id, n)) return { text: CANCEL_SAYS.none(n), failed: true }
  const said = where(one.start.space)
  store.log(row.id, 'cancel', `Cancelled queued “${clip(one.start.title, 80)}” in ${said}`, { requeue: one.start, log: one.log })
  return { text: CANCEL_SAYS.done(clip(one.start.title, 80), said), failed: false }
}

/** The person's Take back of a cancel: the start back in the queue, under its first act (so a drain says it started there). */
export function requeued(store: ParentStore, parent: number, undo: Record<string, unknown> | null): { ok: true; said: string } | { ok: false; why: string } {
  const start = undo?.requeue as QueuedStart | undefined
  if (!start || !Array.isArray(start.space) || typeof start.title !== 'string' || typeof start.brief !== 'string') return { ok: false, why: 'That cancel cannot be put back any more.' }
  const first = typeof undo?.log === 'number' ? store.logById(undo.log) : null
  const log = first?.parent === parent ? first.id : store.log(parent, 'start', `Queued “${clip(start.title, 80)}” again`, null)
  const id = store.enqueue(parent, start, log)
  if (id === null) return { ok: false, why: CANCEL_SAYS.full }
  /* Its first act takes it out of the queue again, by its new number. */
  store.relog(log, first?.parent === parent ? first.target : `Queued “${clip(start.title, 80)}” again`, { queued: id })
  return { ok: true, said: CANCEL_SAYS.back }
}
