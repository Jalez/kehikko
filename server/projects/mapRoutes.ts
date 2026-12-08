import type { Database } from 'bun:sqlite'
import { linkKey, type StepsStatusResult } from 'kehikot-module-protocol'

import type { Entry } from '../../src/shared/inbox.ts'
import type { ParentMark } from '../../src/shared/map.ts'
import { mapAndFlowsOn, setMapAndFlows } from '../git/baseBranch.ts'
import { json, routes, type Desk, type RouteTable } from '../base/routes.ts'
import { LinkMarks } from './linkMarks.ts'
import { projectById } from './projects.ts'
import { editSpaceLinks, readSpaceLinks } from './spaceLinks.ts'
import { readMap } from './spacesMap.ts'
import type { AgentView } from '../../src/shared/agentViews.ts'

/**
 * The Spaces Map for the host's own page (protocol 2.121.0):
 *
 *  - `GET  /host/map?project=<id>&unfold=<id>,<id>` — the map, worked out now (`spacesMap.ts`), with at most
 *    `MAP_UNFOLD_MOST` top-level spaces in full. Read for the page, as every GET here is (`guard.ts` keeps a module's
 *    page out); no module method reaches it.
 *  - `GET  /host/map/views` — which agent modules' `agent.tasks` view the side panel can frame a conversation in, and
 *    whether each keeps the 2.121.0 view contract (`server/agents/agentViews.ts`). Read for the page, like every GET here.
 *  - `GET  /host/map/setting?project=<id>` — whether Map and flows are on in the project.
 *  - `POST /host/map/setting { project, on }` — the person's switch in Settings. The page's alone.
 *  - `POST /host/map/link { project, key, act: 'take-back' | 'keep' }` — the person's press on an agent's link:
 *    Take back removes it, Keep makes it theirs (its `by` cleared). The page's alone; only an agent's link is touched.
 */
export const MAP_ROUTES = {
  read: { method: 'GET', path: '/host/map' },
  views: { method: 'GET', path: '/host/map/views' },
  setting: { method: 'GET', path: '/host/map/setting' },
  setSetting: { method: 'POST', path: '/host/map/setting', pageOnly: true },
  link: { method: 'POST', path: '/host/map/link', pageOnly: true },
} as const satisfies RouteTable

export interface MapRouteDeps {
  db: Database
  /** The Inbox's open entries for a project. */
  entries(project: number): readonly Entry[]
  /** Whose turn each step of an epic is, from `steps.status`'s own cache. */
  turns?(root: string, epic: string): Promise<StepsStatusResult | null>
  /** A module as the person reads it. */
  nameOf(module: string): string
  /** The agent modules whose view the side panel can frame (`agentViews`); none when absent. */
  views?(): AgentView[]
  /** Every page showing the project's Map reads it again. */
  mapChanged(project: number): void
  /** Parent spaces' open watches, by the space key each names: the Map's eye. */
  watched?(project: number): ReadonlyMap<string, number>
  /** The parent spaces and whether each runs its sub-spaces: the Map's switch (protocol 2.128.0). */
  parents?(project: number): ReadonlyMap<string, ParentMark>
}

export function mapDesk(deps: MapRouteDeps): Desk {
  const { db } = deps
  const projectIn = (raw: unknown) => {
    const id = typeof raw === 'number' ? raw : Number(raw ?? '')
    const project = Number.isInteger(id) ? projectById(db, id) : null
    return project && !project.missing ? project : null
  }
  return routes(MAP_ROUTES, {
    read: async (_request, url) => {
      const project = projectIn(url.searchParams.get('project'))
      if (!project) return json({ error: 'There is no project with that id here.' }, 404)
      const unfold = (url.searchParams.get('unfold') ?? '').split(',').map((one) => one.trim()).filter(Boolean)
      const map = await readMap({ db, project, entries: deps.entries(project.id), turns: deps.turns, nameOf: deps.nameOf, ...(deps.watched ? { watched: deps.watched } : {}), ...(deps.parents ? { parents: deps.parents } : {}) }, unfold)
      return json({ ok: true, map })
    },

    views: () => json({ ok: true, views: deps.views?.() ?? [] }),

    setting: (_request, url) => {
      const project = projectIn(url.searchParams.get('project'))
      if (!project) return json({ error: 'There is no project with that id here.' }, 404)
      return json({ ok: true, on: mapAndFlowsOn(project.path) })
    },

    setSetting: async (request) => {
      const body = (await request.json().catch(() => null)) as { project?: unknown; on?: unknown } | null
      const project = projectIn(body?.project)
      if (!project) return json({ error: 'There is no project with that id here.' }, 404)
      if (typeof body?.on !== 'boolean') return json({ error: 'on is true or false.' }, 400)
      const done = setMapAndFlows(project.path, body.on)
      if (done.outcome === 'declined') return json({ ok: false, why: done.why })
      if (done.outcome === 'changed') deps.mapChanged(project.id)
      return json({ ok: true, on: done.on })
    },

    link: async (request) => {
      const body = (await request.json().catch(() => null)) as { project?: unknown; key?: unknown; act?: unknown } | null
      const project = projectIn(body?.project)
      if (!project) return json({ error: 'There is no project with that id here.' }, 404)
      if (typeof body?.key !== 'string' || !['take-back', 'keep', 'stack', 'unstack'].includes(body.act as string)) return json({ error: 'A press names a link by its key, and take-back, keep, stack or unstack.' }, 400)
      const read = readSpaceLinks(project.path)
      if (!read.ok) return json({ ok: false, why: read.why })
      const link = read.file.links.find((one) => linkKey(one) === body.key)
      if (!link) return json({ ok: false, why: 'That link is not there any more.' })
      /* Stacked starts (host slice H2): the person marks any blocks link, theirs or an agent's. */
      if (body.act === 'stack' || body.act === 'unstack') {
        if (link.kind !== 'blocks') return json({ ok: false, why: 'Only a blocks link is stacked: a shares link makes nothing wait.' })
        const done = editSpaceLinks(project.path, { stack: body.key, on: body.act === 'stack' })
        if (done.outcome === 'declined') return json({ ok: false, why: done.why })
        if (done.outcome === 'changed') deps.mapChanged(project.id)
        return json({ ok: true, outcome: done.outcome })
      }
      if (!link.by) return json({ ok: false, why: 'That link is yours already.' })
      const done = editSpaceLinks(project.path, body.act === 'take-back' ? { remove: body.key } : { keep: body.key })
      if (done.outcome === 'declined') return json({ ok: false, why: done.why })
      if (project.uid) new LinkMarks(db).forget(project.uid, body.key)
      deps.mapChanged(project.id)
      return json({ ok: true, outcome: done.outcome })
    },
  })
}
