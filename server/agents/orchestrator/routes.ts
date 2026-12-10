import type { Database } from 'bun:sqlite'

import { parentChange, stopSaid, type ParentsView } from '../../../src/shared/orchestrator.ts'
import { json, routes, type Desk, type RouteTable } from '../../base/routes.ts'
import type { AskedReads } from '../../base/settled.ts'
import { projectById, type Project } from '../../projects/projects.ts'
import type { Orchestration } from './orchestration.ts'
import type { Plannings } from './planning.ts'

/**
 * Parent spaces for the host's own page (protocol 2.128.0). Every write is the page's alone (`pageOnly`, so
 * `PAGE_ONLY` in `guard.ts`): the limits and the answering switch, a space's switch, Stop, Resume and Take back are the
 * person's presses, and no MCP tool reaches any of them. A parent is named by its row id (`parent`), as the view lists
 * it, or by its space (`[]`: Root).
 *
 *  - `GET  /host/orchestrator?project=<id>` — what Settings, a space's header and the space picker show (`ParentsView`),
 *    with the Plan sub-spaces and Organize requests in hand (`planning`, `planning.ts`)
 *  - `POST /host/orchestrator/settings { project, atWork?, startsAnHour?, depth?, answersForMe? }`
 *  - `POST /host/orchestrator/switch { project, space, off }` — one space's running of its sub-spaces (`[]`: the project)
 *  - `POST /host/orchestrator/start { project, space }` — Start sub-spaces in a space's header: on, resumed, told
 *  - `POST /host/orchestrator/stop { project, parent }` — Stop in a space's header
 *  - `POST /host/orchestrator/ask { project, space, kind, kehikko }` — Plan sub-spaces (`kind: 'plan'`) or Organize in a
 *    space's header: its conversation asked to propose a shape, or one started with the kehikko's agent to do so; in
 *    hand until it has proposed
 *  - `POST /host/orchestrator/cancel { project, space }` — Cancel beside "Planning sub-spaces…": the request in hand
 *    taken back, or its conversation told
 *  - `POST /host/orchestrator/take-back { project, id }` — Take back on an act's Inbox item (`act:<id>`)
 */
export const ORCHESTRATOR_ROUTES = {
  read: { method: 'GET', path: '/host/orchestrator' },
  settings: { method: 'POST', path: '/host/orchestrator/settings', pageOnly: true },
  switch: { method: 'POST', path: '/host/orchestrator/switch', pageOnly: true },
  stop: { method: 'POST', path: '/host/orchestrator/stop', pageOnly: true },
  start: { method: 'POST', path: '/host/orchestrator/start', pageOnly: true },
  ask: { method: 'POST', path: '/host/orchestrator/ask', pageOnly: true },
  cancel: { method: 'POST', path: '/host/orchestrator/cancel', pageOnly: true },
  takeBack: { method: 'POST', path: '/host/orchestrator/take-back', pageOnly: true },
} as const satisfies RouteTable

export interface OrchestratorRouteDeps {
  db: Database
  orchestration: Orchestration
  /** The Plan sub-spaces and Organize requests in hand: asked through it, cancelled through it, shown in every view. */
  planning: Plannings
  /**
   * The page's reads, remembered by project so the host reads the view again on news of the inbox and the spaces and
   * tells the page only when it answers differently (#548, `server/base/settled.ts`): a conversation going live or
   * ending in a space moves the view without anything here being written.
   */
  asked?: Pick<AskedReads, 'read'>
}

const NO_PROJECT = 'There is no project with that id here.'

export function orchestratorDesk(deps: OrchestratorRouteDeps): Desk {
  const { db, orchestration, planning, asked } = deps
  const projectIn = (raw: unknown) => {
    const id = typeof raw === 'number' ? raw : Number(raw ?? '')
    const project = Number.isInteger(id) ? projectById(db, id) : null
    return project && !project.missing ? project : null
  }
  const body = async (request: Request): Promise<Record<string, unknown> | null> => {
    const read = (await request.json().catch(() => null)) as unknown
    return read && typeof read === 'object' && !Array.isArray(read) ? (read as Record<string, unknown>) : null
  }
  /** What every answer carries: the parents, and the requests in hand. */
  const viewOf = (project: Project): ParentsView => ({ ...orchestration.view(project), planning: planning.of(project.id) })
  return routes(ORCHESTRATOR_ROUTES, {
    read: (_request, url) => {
      const project = projectIn(url.searchParams.get('project'))
      if (!project) return json({ error: NO_PROJECT }, 404)
      const view = () => viewOf(project)
      return json({ ok: true, parents: asked ? asked.read(String(project.id), 'parents', view) : view() })
    },
    settings: async (request) => {
      const said = await body(request)
      const project = projectIn(said?.project)
      if (!project) return json({ error: NO_PROJECT }, 404)
      const change = parentChange(said)
      if (!change.ok) return json({ ok: false, why: change.why }, 400)
      const done = orchestration.configure(project, change.change)
      return json(done.ok ? { ok: true, parents: viewOf(project) } : done)
    },
    /* The person's switch of one space's running of its sub-spaces: theirs alone, never an agent's. */
    switch: async (request) => {
      const said = await body(request)
      const project = projectIn(said?.project)
      if (!project) return json({ error: NO_PROJECT }, 404)
      const done = orchestration.setOff(project, said?.space, said?.off)
      return json(done.ok ? { ok: true, parents: viewOf(project) } : done, done.ok ? 200 : 400)
    },
    stop: async (request) => {
      const said = await body(request)
      const project = projectIn(said?.project)
      if (!project) return json({ error: NO_PROJECT }, 404)
      const done = await orchestration.stop(project, said?.parent)
      /* What each run's module said, in words: stopped, or why it could not be and that it is held apart. */
      return json(done.ok ? { ok: true, runs: done.runs, said: stopSaid(done.runs), parents: viewOf(project) } : done)
    },
    /* The person's Start sub-spaces: their press alone, never an agent's. It starts nothing itself. */
    start: async (request) => {
      const said = await body(request)
      const project = projectIn(said?.project)
      if (!project) return json({ error: NO_PROJECT }, 404)
      const done = orchestration.start(project, said?.space)
      return json(done.ok ? { ok: true, said: done.said, parents: viewOf(project) } : done)
    },
    /* The person's Plan sub-spaces or Organize: their press alone. It asks for a proposal and changes nothing itself. */
    ask: async (request) => {
      const said = await body(request)
      const project = projectIn(said?.project)
      if (!project) return json({ error: NO_PROJECT }, 404)
      const done = await planning.ask(project, said?.space, said?.kind, said?.kehikko)
      return json(done.ok ? { ok: true, said: done.said, parents: viewOf(project) } : { ok: false, why: done.why })
    },
    /* The person's Cancel of a request in hand: theirs alone. */
    cancel: async (request) => {
      const said = await body(request)
      const project = projectIn(said?.project)
      if (!project) return json({ error: NO_PROJECT }, 404)
      const done = planning.cancel(project.id, said?.space)
      return json(done.ok ? { ok: true, said: done.said, parents: viewOf(project) } : done)
    },
    takeBack: async (request) => {
      const said = await body(request)
      const project = projectIn(said?.project)
      if (!project) return json({ error: NO_PROJECT }, 404)
      if (typeof said?.id !== 'number' || !Number.isInteger(said.id)) return json({ ok: false, why: 'id names one act of a space’s conversation.' }, 400)
      const done = await orchestration.takeBack(project, said.id)
      return json(done.ok ? { ok: true, said: done.said, parents: viewOf(project) } : done)
    },
  })
}
