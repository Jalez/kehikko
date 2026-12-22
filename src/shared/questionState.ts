import type { ActivityItem } from 'kehikot-module-protocol'
import type { Entry, EntryQuestion } from './inboxEntry.ts'

export const sameQuestion = (a: EntryQuestion | undefined, b: EntryQuestion | undefined): boolean =>
  JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

// A replacement question needs a fresh press even when its reporter reuses the timestamp.
export function questionState(was: Entry | undefined, item: ActivityItem, question: EntryQuestion | undefined, now: number, host = false) {
  const same = was && was.state === item.state
  if (was && question && (!host || question.to?.module === 'kehikko.decisions') &&
      (!sameQuestion(was.question, question) || (host && was.closed !== null))) {
    return { entered: Math.max(now, was.entered + 1), answered: undefined }
  }
  const entered = item.since ?? (same ? was.entered : now)
  return {
    entered: same && question && !host ? Math.max(entered, was.entered) : entered,
    answered: question && was?.question?.text === question.text ? was.answered : undefined,
  }
}
