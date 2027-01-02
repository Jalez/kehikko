import { placeSpaceIds } from 'kehikot-module-protocol'
import { closedRuns } from './runCloses.ts'
import { neverStarted } from './startPhase.ts'
import { stackDesk } from './stackDesk.ts'
import { startSpace, type AgentStarts } from './agentStarts.ts'
import { subSpaceReports } from './orchestrator/subSpaceReports.ts'
import { wireDecisions, type Wiring } from './decisionWiring.ts'
import { shownPrimary } from '../../src/shared/kehikkoSettings.ts'
import { routingSettings } from '../projects/kehikkoSettings.ts'
import {
  LIMITS,
  checklistEvaluateParams,
  checklistEvaluation,
  checklistHolderSchema,
  HOST_CALLER,
  SERVICE_CALLER_HEADER,
  SERVICE_PASS_HEADER,
  objectiveControlParams,
  type TrackerRow,
  type SessionAt,
} from 'kehikot-module-protocol'
import { mintServerPass } from 'kehikot-module-protocol/serve'
import { json, routes, type RouteTable } from '../base/routes.ts'
import { projectById, listProjects } from '../projects/projects.ts'
import { spaceTreeView } from '../projects/spaces.ts'
import type { ParentStore } from './orchestrator/store.ts'
import { Objectives, type Inputs } from './objectives.ts'

export const OBJECTIVE_ROUTES = {
  stack: { method: 'POST', path: '/host/merge-stack', pageOnly: true },
  objective: { method: 'POST', path: '/host/objective', pageOnly: true },
} as const satisfies RouteTable

export interface Dependencies extends Wiring {
  holders(): string[]
  firstReconciled(): void
  starts(): AgentStarts
  follows?(db: Wiring['db'], project: number, spaces: string[][], state: 'active' | 'paused' | 'stopped'): void
  trackers: Wiring['trackers'] & {
    rowsHeld(root: string): readonly TrackerRow[]
    ready(root: string): Promise<void>
    signal(root: string): unknown
    refresh(root: string, scope: { refs: string[]; agent: true }, by: 'asked'): Promise<unknown>
    refusal(root: string, by: 'press'): string | null
    spelled(root: string, ref: string): string
  }
  refsOf(root: string, space: string[]): string[] | null
  parents(): ParentStore
  holder(module: string): unknown
}

function checklistEvaluator(deps: Dependencies, root: string): Inputs['evaluate'] {
  return async (goal, row) => {
    const origin = deps.answering(goal.module) && deps.origin(goal.module)
    const descriptor = deps.holder(goal.module)
    const path = checklistHolderSchema.safeParse(descriptor).data?.forRef?.evaluate
    if (!origin || path !== '/api/objective/evaluate' || deps.trackers.refusal(root, 'press')) return null
    const params = checklistEvaluateParams.safeParse({
      project: root,
      kehikko: goal.kehikko,
      row,
      override: goal.overrides?.[row.tracker === 'github' ? 'pr' : 'mr'],
    })
    if (!params.success) return null
    try {
      const response = await fetch(new URL(path, origin), {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: { 'content-type': 'application/json', [SERVICE_CALLER_HEADER]: HOST_CALLER, [SERVICE_PASS_HEADER]: mintServerPass() },
        body: JSON.stringify(params.data),
      })
      return response.ok ? checklistEvaluation.parse(await response.json()) : null
    } catch {
      return null
    }
  }
}

export function stackReport(
  all: ReturnType<Wiring['agentMessages']['all']>,
  to: SessionAt,
  space: string[],
  since: number,
  run: import('./objectiveInputs.ts').StackRun,
) {
  if (!run.session || !run.agent || run.since === undefined) return
  const ids = to.place?.space ?? []
  const messages = all.filter((m) => m.from.module === run.agent && m.from.session === run.session)
  return subSpaceReports(messages, { within: space }, Math.max(since, run.since), {
    module: to.module,
    session: to.session,
    space: [...ids],
    epic: ids[0] ?? null,
    parts: ids.slice(1, 2),
    kehikko: to.place?.kehikko ?? null,
  }).filter((r) => JSON.stringify(r.space) === JSON.stringify(space)).at(-1)?.id
}

function stackInputs(deps: Dependencies, project: number): import('./objectiveInputs.ts').StackInputs {
  return {
    follow: (spaces, state) => deps.follows?.(deps.db, project, spaces, state),
    coordinator(space) {
      const p = deps.parents().find(project, space)
      return p?.token && !p.off && p.stoppedAt === null && p.module && p.session ? { module: p.module, session: p.session } : null
    },
    report: (to, space, since, run) => stackReport(deps.agentMessages.all(project), to, space, since, run),
    run(owner, space, since) {
      const store = deps.parents()
      const p = store.find(project, owner)
      if (!p) return {}
      const matches = (ids: string[]) => JSON.stringify(ids) === JSON.stringify(space)
      const last = deps
        .starts()
        .treeRows(project, p.id, since)
        .filter((r) => matches(startSpace(r)))
        .at(-1)
      const pending = !!last && !closedRuns(deps.db).has(last.id) && !neverStarted(last, Date.now()) && last.outcome !== 'failed'
      return {
        id: last?.id,
        since: last?.at,
        agent: last?.agent.module,
        session: last?.conversation ?? undefined,
        pending,
        active: pending && !last.conversation && Date.now() - last.at < 120000,
        stopped: !!last?.stopped,
        queued: store.queued(p.id).some((q) => matches(q.start.space)),
      }
    },
  }
}

export function wireObjectives(deps: Dependencies) {
  const { db, trackers } = deps
  const started = Date.now()
  const requested = new Map<number, number>()
  const objectives = new Objectives(db, (project) => {
    const at = projectById(db, project)
    if (!at || at.missing) return null
    const root = at.path
    return {
      // An active objective counts as a reader for the existing schedule.
      // signal never forces a refresh and the tracker still owns manual/off.
      ready: async () => {
        await trackers.ready(root)
        trackers.signal(root)
      },
      rows: () => trackers.rowsHeld(root),
      owners: () => ownersOf(root, deps),
      evaluate: checklistEvaluator(deps, root),
      async sessions() {
        const primary = (s: SessionAt) =>
          Number(
            !!s.place?.kehikko &&
              shownPrimary(deps.agentModulesOn(project, s.place.kehikko), routingSettings(db, project, s.place.kehikko, placeSpaceIds({ ...s.place, space: s.place.space ?? undefined }).join('/'), deps.agentModulesOn)) === s.module,
          )
        return (await deps.recipients(project)).sort((a, b) => primary(b) - primary(a))
      },
      capacity(owner) {
        const store = deps.parents()
        for (let i = 0; i <= owner.length; i++) {
          const parent = store.find(project, owner.slice(0, i))
          if (parent && (parent.off || parent.stoppedAt !== null)) return 0
        }
        return store.settings(project).atWork
      },
      ...stackInputs(deps, project),
      now: Date.now,
      started,
      refresh(refs) {
        // A landing can itself schedule a check. Only one bounded request per
        // reconciliation interval, even if a partial read left stale rows.
        if (Date.now() - (requested.get(project) ?? 0) < 300_000) return
        requested.set(project, Date.now())
        void trackers.refresh(root, { refs: refs.slice(0, LIMITS.TRACKER_ASK), agent: true }, 'asked').catch(() => {})
      },
      shown: (to, id) => deps.agentMessages.shown(project, to, id),
      send: (to, space, body) => sendRepair(deps.agentMessages, project, to, space, body),
      changed: () => decisions.planDecisions.look(root),
      notify: (to) => {
        deps.wakes.messagesChanged(project)
        deps.notify(project, to)
      },
    }
  })
  const desk = objectiveDesk(deps, objectives)
  const decisions = wireDecisions({ ...deps, objectives: (project, targets) => objectives.decisions(project, targets) })
  for (const [i, p] of listProjects(db).entries()) {
    if (p.missing) continue
    setTimeout(
      () => {
        decisions.planDecisions.look(p.path)
        decisions.retry(p.id)
        void objectives.look(p.id).then(() => deps.firstReconciled())
      },
      5000 + i * 500,
    ).unref()
  }
  // kehikot-polling: allow reconciliation of active objectives from held evidence when events were missed
  setInterval(() => objectives.all(), 300_000).unref()
  const pending = new Set<string>()
  function reported(root: string) {
    if (pending.has(root)) return
    pending.add(root)
    setTimeout(() => {
      pending.delete(root)
      const project = listProjects(db).find((p) => !p.missing && p.path === root)
      if (project) void objectives.look(project.id)
    }, 3000).unref()
  }
  return { ...decisions, objectives: { look: objectives.look.bind(objectives), reported }, objectiveRoutes: desk }
}

function ownersOf(root: string, { trackers, refsOf }: Dependencies) {
  const owners = new Map<string, string[]>()
  const tree = spaceTreeView(root)
  function walk(nodes: typeof tree, path: string[]) {
    for (const n of nodes) {
      const ids = [...path, n.id]
      for (const ref of refsOf(root, ids) ?? []) {
        const key = trackers.spelled(root, ref)
        if ((owners.get(key)?.length ?? 0) < ids.length) owners.set(key, ids)
      }
      walk(n.children, ids)
    }
  }
  walk(tree, [])
  return new Map(trackers.rowsHeld(root).map((r) => [r.ref, owners.get(trackers.spelled(root, r.ref)) ?? []]))
}

function objectiveDesk(deps: Dependencies, objectives: Objectives) {
  const { db, refsOf } = deps
  return routes(OBJECTIVE_ROUTES, {
    stack: stackDesk(deps, objectives),
    objective: async (request) => {
      const body = await request.json().catch(() => null)
      const at = Number.isSafeInteger(body?.project) && projectById(db, body.project)
      const space = body?.space
      if (
        !at ||
        at.missing ||
        !at.uid ||
        at.uid !== body.uid ||
        typeof body.kehikko !== 'string' ||
        !Array.isArray(space) ||
        !space.every((id: unknown) => typeof id === 'string') ||
        !refsOf(at.path, space)
      )
        return json({ error: 'Unknown checklist scope.' }, 400)
      const module = body.module
      if (typeof module !== 'string' || !checklistHolderSchema.safeParse(deps.holder(module)).data?.forRef?.evaluate)
        return json({ error: 'A checklist holder is required.' }, 403)
      const control = body.control === undefined ? undefined : objectiveControlParams.safeParse(body.control)
      if (control && (!control.success || body.pressed !== true)) return json({ error: 'Press a checklist control.' }, 403)
      return json(objectives.status(at.id, { module, space, kehikko: body.kehikko }, control?.data))
    },
  })
}

export function sendRepair(messages: Wiring['agentMessages'], project: number, to: SessionAt, space: string[], body: string) {
  const sent = messages.send(
    project,
    { module: 'kehikko', name: 'Kehikot', session: '', space, epic: space[0] ?? null, parts: space.slice(1, 2), kehikko: null },
    body,
    { session: { module: to.module, session: to.session } },
    null,
  )
  return sent.ok ? sent.id : null
}
