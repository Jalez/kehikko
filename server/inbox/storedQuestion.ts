import { activityQuestionSchema, LIMITS } from 'kehikot-module-protocol'
import { trackerDecisionSchema } from '../../src/shared/trackerDecision.ts'
import type { EntryQuestion } from '../../src/shared/inbox.ts'
import { isHostEntry, isReservedId } from '../../src/shared/hostIds.ts'

/**
 * The stored question (protocol 2.55.0), read leniently: held to the protocol's shape again, else none.
 * None either of a row under one of the host's ids, or asked for one of them, that the host did not write.
 */
export function questionOf(stored: unknown, row: { module: string; origin: string }): { question?: EntryQuestion } {
  if (!isHostEntry(row) && isReservedId(row.module)) return {}
  if (!stored || typeof stored !== 'object') return {}
  const question = stored as EntryQuestion
  // The record uses [] for no choices. On the wire the field is omitted.
  const read = activityQuestionSchema.safeParse({ ...question, choices: question.choices?.length === 0 ? undefined : question.choices })
  if (!read.success) {
    if (!isHostEntry(row) && !question.to && typeof question.text === 'string' && question.text.trim() && question.text.length <= LIMITS.ACTIVITY_QUESTION)
      return { question: { text: question.text, choices: [] } }
    return {}
  }
  if (!isHostEntry(row) && isReservedId(read.data.to.module)) return {}
  const { text: said, choices, to, replyTo } = read.data
  const targets = trackerDecisionSchema.safeParse(question.trackerTargets)
  return { question: { ...(targets.success ? { trackerTargets: targets.data } : {}), text: said, choices: choices ?? [], to: { module: to.module, session: to.session }, ...(replyTo !== undefined ? { replyTo } : {}) } }
}
