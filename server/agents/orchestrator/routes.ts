import type { Database } from 'bun:sqlite'

import { orchestratorChange, stopSaid } from '../../../src/shared/orchestrator.ts'
import { json, routes, type Desk, type RouteTable } from '../../base/routes.ts'
import { projectById } from '../../projects/projects.ts'
import type { Orchestration } from './orchestration.ts'

/**
 * The project orchestrator for the host's own page (protocol 2.122.0). Every write is the page's alone
 * (`pageOnly`, so `PAGE_ONLY` in `guard.ts`): the choice, the limits, the depth and the answering switch, the
 * binding, Stop, Resume and Take back are the person's presses, and no MCP tool reaches any of them.
 *
 *  - `GET  /host/orchestrator?project=<id>` — what Settings, the bar's line and the log show (`OrchestratorView`).
 *  - `POST /host/orchestrator/settings { project, space?, atWork?, startsAnHour?, depth?, answersForMe? }`
 *  - `POST /host/orchestrator/bind { project, how: 'newest' | 'start' }`
 *  - `POST /host/orchestrator/stop { project }`, `POST /host/orchestrator/resume { project }`
 *  - `POST /host/orchestrator/take-back { project, id }`
 *  - `POST /host/orchestrator/space { project, space, on }` — a space's own orchestrating, the person's switch (host E)
 */
export const ORCHESTRATOR_ROUTES = {
  read: { method: 'GET', path: '/host/orchestrator' },
  settings: { method: 'POST', path: '/host/orchestrator/settings', pageOnly: true },
  bind: { method: 'POST', path: '/host/orchestrator/bind', pageOnly: true },
  stop: { method: 'POST', path: '/host/orchestrator/stop', pageOnly: true },
  resume: { method: 'POST', path: '/host/orchestrator/resume', pageOnly: true },
  takeBack: { method: 'POST', path: '/host/orchestrator/take-back', pageOnly: true },
  space: { method: 'POST', path: '/host/orchestrator/space', pageOnly: true },
} as const satisfies RouteTable

export interface OrchestratorRouteDeps {
  db: Database
  orchestration: Orchestration
}

const NO_PROJECT = 'There is no project with that id here.'

export function orchestratorDesk(deps: OrchestratorRouteDeps): Desk {
  const { db, orchestration } = deps
  const projectIn = (raw: unknown) => {
    const id = typeof raw === 'number' ? raw : Number(raw ?? '')
    const project = Number.isInteger(id) ? projectById(db, id) : null
    return project && !project.missing ? project : null
  }
  const body = async (request: Request): Promise<Record<string, unknown> | null> => {
    const read = (await request.json().catch(() => null)) as unknown
    return read && typeof read === 'object' && !Array.isArray(read) ? (read as Record<string, unknown>) : null
  }
  return routes(ORCHESTRATOR_ROUTES, {
    read: (_request, url) => {
      const project = projectIn(url.searchParams.get('project'))
      if (!project) return json({ error: NO_PROJECT }, 404)
      return json({ ok: true, orchestrator: orchestration.view(project) })
    },
    settings: async (request) => {
      const said = await body(request)
      const project = projectIn(said?.project)
      if (!project) return json({ error: NO_PROJECT }, 404)
      const change = orchestratorChange(said)
      if (!change.ok) return json({ ok: false, why: change.why }, 400)
      const done = orchestration.configure(project, change.change)
      return json(done.ok ? { ok: true, orchestrator: orchestration.view(project) } : done)
    },
    bind: async (request) => {
      const said = await body(request)
      const project = projectIn(said?.project)
      if (!project) return json({ error: NO_PROJECT }, 404)
      if (said?.how !== 'newest' && said?.how !== 'start') return json({ ok: false, why: 'how is newest or start.' }, 400)
      const done = await orchestration.bind(project, said.how)
      return json(done.ok ? { ok: true, orchestrator: orchestration.view(project) } : done)
    },
    stop: async (request) => {
      const project = projectIn((await body(request))?.project)
      if (!project) return json({ error: NO_PROJECT }, 404)
      const done = await orchestration.stop(project)
      /* What each run's module said, in words: stopped, or why it could not be and that it is held apart (host slice H3). */
      return json(done.ok ? { ok: true, runs: done.runs, said: stopSaid(done.runs), orchestrator: orchestration.view(project) } : done)
    },
    resume: async (request) => {
      const project = projectIn((await body(request))?.project)
      if (!project) return json({ error: NO_PROJECT }, 404)
      const done = orchestration.resume(project)
      return json(done.ok ? { ok: true, orchestrator: orchestration.view(project) } : done)
    },
    takeBack: async (request) => {
      const said = await body(request)
      const project = projectIn(said?.project)
      if (!project) return json({ error: NO_PROJECT }, 404)
      if (typeof said?.id !== 'number' || !Number.isInteger(said.id)) return json({ ok: false, why: 'id names one act of the log.' }, 400)
      const done = await orchestration.takeBack(project, said.id)
      return json(done.ok ? { ok: true, said: done.said, orchestrator: orchestration.view(project) } : done)
    },
    /* The person's switch for a space's own orchestrating (host E): theirs alone, never an agent's. */
    space: async (request) => {
      const said = await body(request)
      const project = projectIn(said?.project)
      if (!project) return json({ error: NO_PROJECT }, 404)
      const done = orchestration.setOrchestrating(project, said?.space, said?.on)
      return json(done.ok ? { ok: true, orchestrator: orchestration.view(project) } : done)
    },
  })
}
