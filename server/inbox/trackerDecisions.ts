import type { TrackerRow } from 'kehikot-module-protocol'
import type { Entry } from '../../src/shared/inboxEntry.ts'
import { fullTrackerRevision, trackerTargetKind, trackerTargetRef, trackerTargetUrl, type TrackerTarget } from '../../src/shared/trackerDecision.ts'
import { isAnswered } from '../../src/shared/inbox.ts'
import { identity, rowIdentity } from '../../src/shared/trackerIdentity.ts'

export const trackerTargetId = (target: TrackerTarget) => identity(target, trackerTargetKind(target), target.number)

function trackerDecisionQuestion(entry: Entry, targets: TrackerTarget[]): NonNullable<Entry['question']> {
  const remaining = targets.filter((target) => !target.outcome)
  const refs = remaining.map(trackerTargetRef).join(', ')
  return {
    text: refs ? `${entry.label} (${refs})` : entry.label,
    choices: remaining.length ? ['Approve remaining items', 'Decline'] : [],
    to: { module: entry.module, session: entry.session! },
    trackerTargets: targets,
  }
}

function trackerDecisionUpdate(entry: Entry, rows: ReadonlyMap<string, TrackerRow>, now: number): Entry | null {
  const targets = entry.question?.trackerTargets
  if (!targets || entry.answered?.entered === entry.entered) return null
  let changed = false
  const updated = targets.map((target): TrackerTarget => {
    if (target.outcome) return target
    const row = rows.get(trackerTargetId(target))
    if (!row || row.kind !== trackerTargetKind(target) || !(Date.parse(row.readAt) >= entry.opened)) return target
    const outcome = trackerOutcome(target, row)
    if (!outcome) return target
    changed = true
    return { ...target, outcome }
  })
  if (!changed) return null
  const remaining = updated.some((target) => !target.outcome)
  const entered = Math.max(now, entry.entered + 1)
  return {
    ...entry,
    entered,
    dismissed: entry.dismissed === entry.entered ? entered : entry.dismissed,
    detail: trackerDecisionDetails(updated),
    question: trackerDecisionQuestion(entry, updated),
    closed: remaining ? null : now,
    how: remaining ? null : 'tracker-resolved',
  }
}

function trackerOutcome(target: TrackerTarget, row: TrackerRow): TrackerTarget['outcome'] {
  if (row.state === 'closed') return 'closed'
  if (target.condition === 'closed' || !row.headSha || !fullTrackerRevision.test(row.headSha)) return
  if (row.headSha.toLowerCase() !== target.revision.toLowerCase()) return 'revision changed'
  if (row.state === 'merged') return 'merged'
}

export function newTrackerDecision(entry: Pick<Entry, 'module' | 'name' | 'session' | 'label' | 'place'>, targets: TrackerTarget[], now: number): Entry {
  const item: Entry = {
    ...entry, id: `tracker-decision:${crypto.randomUUID()}`,
    state: 'attention', origin: 'activity', priority: 'normal', refs: targets.map(trackerTargetRef),
    entered: now, opened: now, closed: null, how: null, seen: null, dismissed: null,
  }
  item.question = trackerDecisionQuestion(item, targets)
  return item
}

export function trackerDecisionRefs(entries: readonly Entry[]): string[] {
  return entries.filter((entry) => !isAnswered(entry)).flatMap((entry) =>
    entry.question?.trackerTargets?.filter((target) => !target.outcome).map(trackerTargetRef) ?? [])
}

export function reconcileDecisions(entries: readonly Entry[], fresh: readonly TrackerRow[], now: number, notify: (entry: Entry) => void): Entry[] {
  const rows = new Map(fresh.map((row) => [rowIdentity(row), row]))
  const updates: Entry[] = []
  for (const entry of entries) {
    const updated = trackerDecisionUpdate(entry, rows, now)
    if (!updated) continue
    notify(updated)
    updates.push(updated)
  }
  return updates
}

export function trackerDecisionDetails(targets: readonly TrackerTarget[]): string {
  return targets.filter((target) => target.outcome).map((target) =>
    `${trackerTargetUrl(target)} — ${target.outcome === 'closed' && target.condition === 'merged' ? 'closed without merging' : target.outcome}`,
  ).join('\n')
}

export function trackerDecisionAnswer(targets: readonly TrackerTarget[]): string {
  return targets.filter((target) => !target.outcome).map((target) =>
    target.condition === 'merged' ? `${trackerTargetUrl(target)} at ${target.revision}` : trackerTargetUrl(target),
  ).join('\n')
}
