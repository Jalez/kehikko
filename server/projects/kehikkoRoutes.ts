import { projectPrimary, type ProjectPrimaryDeps } from './projectPrimary.ts'
import type { Database } from 'bun:sqlite'

import { listCanvases } from './canvases.ts'
import { copiedSaid, copyKehikko, elsewhere as kehikotElsewhere } from './fromProject.ts'
import { editKehikkoSettings, type KehikkoSettingsEdit } from './kehikkoSettings.ts'
import { listKehikkoSkills, removeKehikkoSkill, saveKehikkoSkill, skillsRel } from './kehikkoSkills.ts'
import { projectById } from './projects.ts'
import type { SpaceKehikot } from './spaceKehikot.ts'
import { isSpaceKey, spaceKehikkoOf } from '../../src/shared/spaceKehikot.ts'
import { instanceView } from '../../src/shared/instances.ts'
import { keepInstanceView } from './instanceState.ts'
import { MODULE_ID, SPACE_ID } from 'kehikot-module-protocol'
import { json, routes, type Desk, type RouteTable } from '../base/routes.ts'

/**
 * One kehikko's own things, for the page:
 *
 *  - `GET  /host/kehikot/elsewhere`, `POST /host/kehikot/copy` — "From another project" in the New kehikko dialog. The copy is the page's alone.
 *  - `GET  /host/kehikko-skills`, `POST /host/kehikko-skills` — its skills. The POST is the page's alone.
 *  - `GET  /host/kehikko-settings`, `POST /host/kehikko-settings` — its settings. The POST is the page's alone.
 *  - `GET  /host/space-kehikot`, `POST /host/space-kehikot` — the kehikko each space uses
 *    (`spaceKehikot.ts`). The POST is the page's alone.
 */
export const KEHIKKO_ROUTES = {
  elsewhere: { method: 'GET', path: '/host/kehikot/elsewhere' },
  copy: { method: 'POST', path: '/host/kehikot/copy', pageOnly: true },
  skills: { method: 'GET', path: '/host/kehikko-skills' },
  editSkills: { method: 'POST', path: '/host/kehikko-skills', pageOnly: true },
  settings: { method: 'GET', path: '/host/kehikko-settings' },
  editSettings: { method: 'POST', path: '/host/kehikko-settings', pageOnly: true },
  spaceKehikot: { method: 'GET', path: '/host/space-kehikot' },
  rememberSpaceKehikko: { method: 'POST', path: '/host/space-kehikot', pageOnly: true },
  instanceView: { method: 'POST', path: '/host/instance-view', pageOnly: true },
} as const satisfies RouteTable

export interface KehikkoRouteDeps extends ProjectPrimaryDeps {
  wakes: { woke(canvas: number): void }
  /** The kehikko each space uses (`spaceKehikot.ts`). */
  spaceKehikot: SpaceKehikot
}

type SettingsBody = { space?: unknown; kehikko?: unknown; primary?: unknown; secondary?: unknown; tertiary?: unknown; later?: unknown }

function settingsEdit(body: SettingsBody, agents: string[]): KehikkoSettingsEdit | null {
  if ('tertiary' in body) {
    if ('primary' in body || 'secondary' in body || 'later' in body) return null
    return body.tertiary === null || typeof body.tertiary === 'string' ? { tertiary: body.tertiary } : null
  }
  if ('secondary' in body) {
    if ('primary' in body || 'later' in body) return null
    return body.secondary === null || typeof body.secondary === 'string' ? { secondary: body.secondary } : null
  }
  if (body.later === true) return { later: agents }
  return body.primary === null || typeof body.primary === 'string' ? { primary: body.primary } : null
}

async function editSkills(db: Database, request: Request) {
  const body = (await request.json().catch(() => null)) as
    | { kehikko?: unknown; act?: unknown; name?: unknown; description?: unknown; body?: unknown; was?: unknown }
    | null
  const canvas = listCanvases(db).find((one) => one.id === body?.kehikko)
  if (!body || !canvas) return json({ error: 'There is no kehikko with that id.' }, 404)
  const project = canvas.project === null ? null : projectById(db, canvas.project)
  if (body.act === 'remove') {
    const done = removeKehikkoSkill(project?.path ?? null, canvas.key, body.name)
    return done.ok ? json({ said: done.said }) : json({ error: done.why }, done.status)
  }
  if (body.act !== 'save') return json({ error: 'act is save or remove.' }, 400)
  const done = saveKehikkoSkill(project?.path ?? null, canvas.key, body)
  return done.ok ? json({ skill: done.skill, said: done.said }) : json({ error: done.why }, done.status)
}

export function kehikkoDesk(deps: KehikkoRouteDeps): Desk {
  const { db, wakes, agentModulesOfCanvas, kehikkoSettingsAnswer, spaceKehikot } = deps
  return routes(KEHIKKO_ROUTES, {
    /* "From another project" in the New kehikko dialog (`server/projects/fromProject.ts`): every other
       project, recent first, with its kehikot — the frame's rows and each kehikko's skill names,
       nothing of the project's data. The copy itself is the page's alone (`PAGE_ONLY`); an agent
       makes one through the door's `create_kehikko`. */
    elsewhere: (_request, url) => {
      const id = Number(url.searchParams.get('project'))
      return json({ projects: kehikotElsewhere(db, Number.isInteger(id) && id > 0 ? id : null) })
    },
    copy: async (request) => {
      const body = (await request.json().catch(() => null)) as { from?: unknown; into?: unknown; name?: unknown; take?: unknown } | null
      if (!body) return json({ error: 'Say which kehikko to copy and into which project.' }, 400)
      const copied = copyKehikko(db, body)
      if (!copied.ok) return json({ error: copied.why }, copied.status)
      wakes.woke(copied.canvas.id)
      return json({ canvas: copied.canvas, said: copiedSaid(copied, []) }, 201)
    },

    /* A kehikko's own skills (`server/projects/kehikkoSkills.ts`, protocol 2.53.0):
       the person's, for every agent session on that kehikko. The GET is the
       page's list; the POST — save, rename, remove — is in `PAGE_ONLY`, and no
       MCP tool writes one. */
    skills: (_request, url) => {
      const canvas = listCanvases(db).find((one) => one.id === Number(url.searchParams.get('kehikko')))
      if (!canvas) return json({ error: 'There is no kehikko with that id.' }, 404)
      const project = canvas.project === null ? null : projectById(db, canvas.project)
      return json({ skills: listKehikkoSkills(project?.path ?? null, canvas.key), folder: project ? skillsRel(canvas.key) : null })
    },
    editSkills: (request) => editSkills(db, request),

    /* A kehikko's own settings (`server/projects/kehikkoSettings.ts`): which agent module is primary. The
       GET is the page's; the POST is in `PAGE_ONLY`, and no MCP tool reads or changes them. */
    settings: (_request, url) => {
      const space = url.searchParams.get('space') ?? ''
      if (!isSpaceKey(space)) return json({error: 'Invalid space'}, 400)
      const canvas = listCanvases(db).find((one) => one.id === Number(url.searchParams.get('kehikko')))
      if (!canvas) return json({ error: 'There is no kehikko with that id.' }, 404)
      if (canvas.project === null) return json({ settings: { primary: null, later: [] }, agents: [], primary: null, due: false })
      return json(kehikkoSettingsAnswer(canvas, canvas.project, space))
    },
    editSettings: async (request) => {
      const body = (await request.json().catch(() => null)) as SettingsBody | null
      const canvas = listCanvases(db).find((one) => one.id === body?.kehikko)
      if (!body || !canvas) return json({ error: 'There is no kehikko with that id.' }, 404)
      if (canvas.project === null) return json({ error: 'That kehikko stands in no project.' }, 409)
      if ('projectPrimary' in body) return projectPrimary(deps, canvas.project, body.projectPrimary)
      const space = body.space
      if (!isSpaceKey(space)) return json({error: 'Invalid space'}, 400)
      const agents = agentModulesOfCanvas(canvas)
      const edit = settingsEdit(body, agents)
      if (!edit) return json({ error: 'Say primary, secondary or tertiary (a module id or null) or later: true.' }, 400)
      const done = editKehikkoSettings(db, canvas.project, canvas.key, edit, agents, undefined, space)
      if (!done.ok) return json({ error: done.why }, done.status)
      return json(kehikkoSettingsAnswer(canvas, canvas.project, space))
    },

    /* The kehikko each space uses (`server/projects/spaceKehikot.ts`): what going back to a
       space opens. The GET is every project's; the POST — the page saying which kehikko it showed in a
       space — is in `PAGE_ONLY`, and no MCP tool writes it. */
    spaceKehikot: () => json({ ok: true, remembered: spaceKehikot.all() }),
    rememberSpaceKehikko: async (request) => {
      const said = spaceKehikkoOf(await request.json().catch(() => null))
      if (!said) return json({ ok: false, why: 'Say the project id, the space (its path of ids, or empty for none) and the key of the kehikko shown there.' }, 400)
      if (!spaceKehikot.remember(said.project, said.space, said.kehikko)) return json({ ok: false, why: 'There is no project with that id.' }, 404)
      return json({ ok: true, remembered: spaceKehikot.all() })
    },

    /* How the person set up a module's container in a space — filters, scope, version, refresh — kept for
       the space's instance of it (`server/projects/instanceState.ts`, protocol 2.133.0), so another kehikko
       in that space shows it the same. The page's alone (`PAGE_ONLY`); no MCP tool writes it. */
    instanceView: async (request) => keptView(db, await request.json().catch(() => null)),
  })
}

/** `POST /host/instance-view`: one module's view in one space, kept for its instance (protocol 2.133.0). */
function keptView(db: Database, said: unknown): Response {
  const body = (said && typeof said === 'object' ? said : {}) as { project?: unknown; space?: unknown; module?: unknown; view?: unknown }
  const space = Array.isArray(body.space) && body.space.every((id) => typeof id === 'string' && SPACE_ID.test(id)) ? (body.space as string[]) : null
  if (typeof body.project !== 'number' || !Number.isInteger(body.project) || space === null || typeof body.module !== 'string' || !MODULE_ID.test(body.module)) {
    return json({ ok: false, why: 'Say the project id, the space (its path of ids, empty for the root), the module and its view.' }, 400)
  }
  if (!keepInstanceView(db, body.project, space.join('/'), body.module, instanceView(body.view))) return json({ ok: false, why: 'There is no project with that id.' }, 404)
  return json({ ok: true })
}
