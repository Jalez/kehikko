import { SPACE_EDIT_SAYS, spacesLinkResult, spacesParentResult } from 'kehikot-module-protocol'

import { hold } from '../../src/shared/grants.ts'
import { json, routes, type Desk, type RouteTable } from '../base/routes.ts'
import type { Project } from '../projects/projects.ts'
import type { SpaceMap } from './spaceMap.ts'

/**
 * The person's edits of the spaces' map from a module's page (protocol 2.132.0, `spaces.link` and `spaces.parent`):
 * `POST /host/spaces/edit { module, project, pressed, method, params }`, `pageOnly` (so `PAGE_ONLY` in `guard.ts`): only
 * this host's own page reaches it, and the page sends it only for a call that came during the person's fresh press in
 * the module's frame (`src/host/spaceEdits.ts`). Here: the page says so (`pressed`), the module is registered and its
 * manifest asks for the method's capability (`hold`), and no conversation's token rides along. Then it is the
 * person's edit (`SpaceMap.edit`, `SpaceMap.parent`). Every refusal is the method's `declined`, with why.
 */
export const SPACE_MAP_ROUTES = {
  edit: { method: 'POST', path: '/host/spaces/edit', pageOnly: true },
} as const satisfies RouteTable

export interface SpaceMapRouteDeps {
  map: SpaceMap
  /** Whether a module is registered here. */
  known(module: string): boolean
  /** Whether its manifest, as the last sweep read it, asks for the capability. */
  may(module: string, capability: string): boolean
  /** The project with that id, or null. */
  projectOf(id: number): Project | null
}

export const SPACE_EDIT_ROUTE_SAYS = {
  module: 'This host has no module registered under that id, so it changes nothing for it.',
  project: 'There is no project with that id here, so nothing was changed.',
} as const

export function spaceMapDesk(deps: SpaceMapRouteDeps): Desk {
  return routes(SPACE_MAP_ROUTES, {
    edit: async (request) => {
      const body = (await request.json().catch(() => null)) as { module?: unknown; project?: unknown; pressed?: unknown; method?: unknown; params?: unknown } | null
      if (!body || typeof body.module !== 'string' || body.module.length > 64) return json({ ok: false, error: 'An edit names a module.' }, 400)
      const method = body.method
      if (method !== 'spaces.link' && method !== 'spaces.parent') return json({ ok: false, error: 'An edit is spaces.link or spaces.parent.' }, 400)
      const no = (why: string) =>
        json({ ok: true, data: method === 'spaces.link' ? spacesLinkResult.parse({ outcome: 'declined', why }) : spacesParentResult.parse({ outcome: 'declined', why }) })
      if (!deps.known(body.module)) return no(SPACE_EDIT_ROUTE_SAYS.module)
      const held = hold(method, (capability) => deps.may(body.module as string, capability))
      if (held.held) return no(held.why)
      if (body.pressed !== true) return no(SPACE_EDIT_SAYS.noPress)
      if (body.params && typeof body.params === 'object' && 'token' in body.params) return no(SPACE_EDIT_SAYS.pageToken)
      const id = typeof body.project === 'number' && Number.isInteger(body.project) ? body.project : null
      const project = id === null ? null : deps.projectOf(id)
      if (!project || project.missing) return no(SPACE_EDIT_ROUTE_SAYS.project)
      return json({ ok: true, data: method === 'spaces.link' ? deps.map.edit(project, body.params, { kind: 'person' }) : deps.map.parent(project, body.params) })
    },
  })
}
