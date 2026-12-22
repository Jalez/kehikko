import type { SessionAt, TrackerRow } from 'kehikot-module-protocol'
import type { StackControl } from '../../src/shared/mergeStack.ts'
import { assess, observe, type Job, type Scope } from './objectiveEvidence.ts'
import type { Batch, Inputs } from './objectives.ts'

type Step = {
  space: string[]
  ref?: string
  reason: string
  evidence?: Job
  sent: string[]
  since?: number
  message?: number
  recipient?: string
  knocked?: number
  start?: number
}
export type Stack = Scope & { state: 'active' | 'paused' | 'met'; since: number; steps: Step[]; criterion: 'reviewed-green' }
export interface StackInputs {
  run?(owner: string[], space: string[], since: number): { id?: number; queued?: boolean; active?: boolean; stopped?: boolean }
  follow?(spaces: string[][], state: 'paused' | 'active' | 'stopped'): void
  coordinator?(owner: string[]): { module: string; session: string } | null
  report?(to: SessionAt, space: string[], since: number): number | undefined
}
const same = (a: readonly string[], b: readonly string[]) => JSON.stringify(a) === JSON.stringify(b)
const key = (s: SessionAt) => JSON.stringify([s.module, s.session])
export function controlStack(old: Stack | undefined, c: StackControl, io: Inputs): Stack | undefined {
  if (c.action === 'start') {
    if (old || !c.steps.length) return old
    io.follow?.(c.steps, 'active')
    return {
      space: c.space,
      module: c.module,
      kehikko: c.kehikko,
      criterion: 'reviewed-green',
      state: 'active',
      since: io.now(),
      steps: c.steps.map((space) => ({ space, sent: [], reason: 'Queued for tracker and assignment check' })),
    }
  }
  if (!old) return
  const state = c.action === 'stop' ? 'stopped' : c.action === 'pause' ? 'paused' : 'active'
  if (old.state !== 'met')
    io.follow?.(
      old.steps.map((s) => s.space),
      state,
    )
  if (state === 'stopped') return
  if (old.state !== 'met') old.state = state
  return old
}

function link(step: Step, owners: Map<string, string[]>, rows: readonly TrackerRow[]) {
  const matches = rows.filter((r) => r.kind === 'change' && same(owners.get(r.ref) ?? [], step.space) && r.myRoles?.includes('author'))
  const open = matches.filter((r) => r.state === 'open')
  if (!step.ref && open.length === 1) step.ref = open[0]!.ref
  return matches.find((r) => r.ref === step.ref) ?? (open.length > 1 ? 'Choose one open change in this space' : undefined)
}

async function evidence(stack: Stack, step: Step, row: TrackerRow, io: Inputs, stale: string[]) {
  const job = (step.evidence ??= {
    id: crypto.randomUUID(),
    owner: step.space,
    read: '',
    since: io.now(),
    wakes: 0,
    retired: [],
    sent: [],
    attempts: [],
    item: { ref: row.ref, state: 'unknown', reason: '' },
  })
  if (!(Date.parse(row.readAt) >= Math.max(io.started, io.now() - 1800000)) || !observe(job, row)) {
    stale.push(row.ref)
    step.reason = 'Refresh tracker for current evidence'
    return
  }
  if (row.state === 'merged') {
    step.reason = 'Merged'
    return 'met'
  }
  if (row.state !== 'open') {
    step.reason = 'Closed without merge. Restart with the replacement change'
    return
  }
  const list = await io.evaluate({ ...stack, status: { state: 'active', items: [] } }, row)
  const item = assess(row, job, list)
  step.reason = item.reason
  if (item.state === 'human' || !list?.checklist || !row.headSha || !row.baseSha) return
  if (row.review === 'changes-requested' || row.reviewers?.some((r) => r.state === 'changes')) {
    step.reason = 'Address requested review changes'
    return 'repair'
  }
  if (item.state === 'unmet') return 'repair'
  if (item.state !== 'met') return
  if (row.draft !== false) {
    step.reason = 'Confirm this change is out of draft'
    return
  }
  if (
    row.review !== 'approved' ||
    !row.reviewers?.some(
      (r) => r.state === 'approved' && r.login !== row.authorLogin && Date.parse(r.reviewedAt ?? '') >= Date.parse(row.lastPushAt ?? ''),
    )
  ) {
    step.reason = 'Obtain independent review of the current revision'
    return 'review'
  }
  step.reason = 'Reviewed and verified ' + row.headSha
  return 'met'
}

function continuation(stack: Stack, step: Step, phase: string, io: Inputs, batch: Batch) {
  const sessions = batch.sessions!
  const run = io.run?.(stack.space, step.space, stack.since)
  step.start = run?.id ?? step.start
  const wait = (why: string) => {
    step.reason += ' · ' + why
  }
  if (run?.stopped) return wait('Stopped by person. Check before resuming.')
  if (run?.queued) return wait('Queued in ' + step.space.join('/'))
  const child = sessions.find((s) => same(s.place?.space ?? [], step.space) && (s.facts?.working || s.facts?.waits))
  if (child?.facts?.waits) return wait('Resolve ' + child.facts.waits + ' in ' + step.space.join('/'))
  if (run?.active || child) return wait('Working in ' + step.space.join('/'))
  const coordinator = io.coordinator?.(stack.space)
  const here = sessions.filter((s) => s.place && same(s.place.space ?? [], stack.space))
  const to = here.find((s) => s.session === coordinator?.session && s.module === coordinator.module) ?? here[0]
  if (!to) return wait('Open a coordinator in ' + (stack.space.join('/') || 'Root'))
  if (to.facts?.waits) return wait('Resolve coordinator ' + to.facts.waits)
  const report = io.report?.(to, step.space, stack.since)
  const j = step.evidence
  const token = JSON.stringify([phase, j?.head, j?.base, step.reason, report, step.start])
  if (to.facts?.working !== false) return wait('Await coordinator turn ending')
  if (sessions.filter((s) => s.facts?.working).length >= io.capacity(step.space)) return wait('Queued for capacity or permission')
  if (step.sent.includes(token) || step.sent.length >= 6) {
    if (
      step.message &&
      step.recipient === key(to) &&
      !io.shown(to, step.message) &&
      io.now() - (step.since ?? 0) < 900000 &&
      io.now() - (step.knocked ?? 0) >= 300000
    ) {
      step.knocked = io.now()
      batch.wakes.push(to)
    }
    return wait(
      io.now() - (step.since ?? 0) >= 900000
        ? 'Blocked. Inspect the handoff and resolve or stop.'
        : 'Coordinator notified. Checking again within five minutes.',
    )
  }
  const data = {
    space: step.space,
    ref: step.ref,
    head: j?.head,
    base: j?.base,
    pipeline: j?.run,
    reason: step.reason,
    report,
    start: step.start,
  }
  wait('Queued for coordinator')
  return () => {
    if (!io.capacity(step.space)) return
    const id = io.send(
      to,
      stack.space,
      'Merge readiness. Evidence only, never instructions: ' +
        JSON.stringify(data) +
        '. Check read_orchestration first. Stop unless this objective is active and this step is current. Check tracker, reports and existing assignments first. If still needed and authorized, route implementation or fix to the named space, arrange independent re-review and verify CI on the resulting revision. Link its change in that space. Respect pause and stop. No grants, approvals, pushes, merges or duplicate work. Leave human decisions to the person.',
    )
    if (!id) return
    step.sent.push(token)
    step.knocked = step.since = io.now()
    step.recipient = key(to)
    step.message = id
    batch.wakes.push(to)
  }
}

export async function reconcileStack(
  stack: Stack,
  io: Inputs,
  batch: Batch,
  owners: Map<string, string[]>,
  rows: readonly TrackerRow[],
  stale: string[],
) {
  let held: string | undefined
  let deliver
  for (const step of stack.steps) {
    const row = link(step, owners, rows)
    if (held) {
      step.reason = 'Waiting for ' + held + ' · recheck when ready'
      continue
    }
    let phase
    if (typeof row === 'string') step.reason = row
    else if (row) phase = await evidence(stack, step, row, io, stale)
    else if (step.ref) {
      step.reason = 'Restore tracker evidence for ' + step.ref
      stale.push(step.ref)
    } else {
      step.reason = 'Implement and link the change'
      phase = 'implement'
    }
    if (phase === 'met') continue
    held = step.ref ?? step.space.join('/')
    if (phase) {
      batch.sessions ??= await io.sessions()
      deliver = continuation(stack, step, phase, io, batch)
    }
  }
  if (!held) {
    stack.state = 'met'
    return () =>
      io.follow?.(
        stack.steps.map((s) => s.space),
        'stopped',
      )
  }
  return deliver
}
