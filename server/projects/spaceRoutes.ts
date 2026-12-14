import type { Database } from 'bun:sqlite'
import { marksOf } from './dispositions.ts'
import { epicsIn } from './holdings.ts'
import { projectById } from './projects.ts'
import { json, jsonText, routes, type Desk, type RouteTable } from '../base/routes.ts'
import { summaryRefusal } from 'kehikot-module-protocol'
import { spaceEditIn, spaceTree, type SpaceDescribeEdit, type SpaceEdit, type SpaceEdited } from './spaces.ts'
import { describeEditIn } from './spaceSummary.ts'
import { giveSpaceKehikko, kehikkoChoiceIn, kehikkoPlanOf } from './newSpaceKehikko.ts'
import { spacesUnreadSaid } from './spacesFile.ts'
import { spaceStore } from '../base/spaceStore.ts'

/**
 * One project's epics, its tree of spaces, and the marks on its refs:
 *
 *  - `GET  /host/epics` — the epics and the spaces they make, for the host's own header.
 *  - `POST /host/spaces` — one edit of the project's spaces, through the one writer (`editSpaces`). There is no
 *    other write here: an epic is a top-level space and a part a space under it, made, renamed, moved and
 *    removed as every space is.
 *  - `GET  /host/dispositions` — the marks people have put on the project's refs.
 */
export const SPACE_ROUTES = {
  epics: { method: 'GET', path: '/host/epics' },
  spaces: { method: 'POST', path: '/host/spaces' },
  dispositions: { method: 'GET', path: '/host/dispositions' },
} as const satisfies RouteTable

export interface SpaceRouteDeps {
  db: Database
  wakes: { epicsChanged(project: number): void; spaceKehikotChanged(): void }
  /** The epics in one epics directory (`listEpics`, the one reader's). */
  listEpics(dir: string): Parameters<typeof spaceTree>[1]
  /** One edit of a project's spaces, made and told. */
  spacesEdited(project: { id: number; path: string }, edit: SpaceEdit | SpaceDescribeEdit): SpaceEdited
}

/**
 * A new space with its one kehikko, chosen by the person making it (`newSpaceKehikko.ts`): checked first, made after.
 * None chosen: no row, so it uses its parent's kehikko (Jalez/kehikko#731); `{}` asks for a new empty one.
 */
function createdWithKehikko(deps: SpaceRouteDeps, project: { id: number; path: string }, edit: Extract<SpaceEdit, { create: unknown }>, asked: unknown) {
  if (asked === undefined || asked === null) return { ...deps.spacesEdited(project, edit), kehikko: null }
  const choice = kehikkoChoiceIn(asked)
  const plan = choice.ok ? kehikkoPlanOf(deps.db, project.id, choice.choice) : choice
  if (!plan.ok) return { outcome: 'declined', why: plan.why, path: null, tree: [] }
  const done = deps.spacesEdited(project, edit)
  if (done.outcome !== 'changed' || !done.path) return done
  const given = giveSpaceKehikko(deps.db, project.id, done.path, edit.create.name, plan.plan)
  /* Said once the space has its kehikko, so a page that goes into it opens that kehikko. */
  deps.wakes.spaceKehikotChanged()
  if (!given.ok) return { ...done, kehikko: null, why: given.why }
  return { ...done, kehikko: { id: given.canvas.id, key: given.canvas.key, name: given.canvas.name } }
}

/** Each desk's own name for what it keeps (`GET /host/epics`). */
let desks = 0

export function spaceDesk(deps: SpaceRouteDeps): Desk {
  const { db, listEpics, spacesEdited } = deps
  const desk = ++desks
  return routes(SPACE_ROUTES, {
    /*
     * One project's epics, for the host's own header.
     *
     * The same reading `epics.list` gives a framed module, asked for by the
     * page rather than through `/host/call` — because the page is the host and
     * is not a module: it has no registration, so `answer` would refuse it with
     * `unknown-module`, and inventing a registration for the host inside its
     * own host would be worse than a second route.
     *
     * `holds` is the field that matters and it is why this is not just a list.
     * A project with no `.kehikot/host/epics` and a project whose `.kehikot/host/epics` is empty
     * both answer with no epics, and only one of those is a project with none.
     */
    epics: (_request, url) => {
      const asked = Number(url.searchParams.get('project') ?? '')
      const project = Number.isInteger(asked) ? projectById(db, asked) : null
      if (!project) return json({ error: 'There is no project with that id.' }, 404)
      /* Written once per version of the project (`spaceStore.derive`; big-projects): the page asks on every change it is
         told of, and on a project of a thousand spaces the listing, the tree and the check of the file were each a copy
         of all of it per ask. Per desk, so two desks reading through different listings never share an answer. */
      const text = spaceStore.derive(project.path, `GET /host/epics\n${desk}`, () => {
        const dir = epicsIn(project.path)
        const epics = dir ? listEpics(dir) : []
        /* The tree of spaces beside the epics it is made from (`server/projects/spaces.ts`), read off the same listing.
           A `spaces.json` that will not read is said, as `unread`, in place of a tree (`spacesFile.ts`). */
        const unread = spacesUnreadSaid(project.path)
        return JSON.stringify({ holds: dir !== null, epics, spaces: dir ? spaceTree(project.path, epics) : [], ...(unread ? { unread } : {}) })
      })
      return jsonText(text)
    },

    /*
     * One edit of the project's spaces, from the space picker in the bar: `{ project, create | rename |
     * move | remove }` (`spaceEditIn`); a create may carry `kehikko`, the new space's (`newSpaceKehikko.ts`),
     * and is answered with the kehikko it got. The one writer is `editSpaces`; the door's space tools come to
     * the same function. A remove without `confirm` is answered `confirm` with what would go.
     */
    spaces: async (request) => {
      const body = (await request.json().catch(() => null)) as ({ project?: unknown } & Record<string, unknown>) | null
      if (!body || typeof body.project !== 'number') return json({ error: 'An edit of the spaces names one project and one change.' }, 400)
      const project = projectById(db, body.project)
      if (!project) return json({ error: 'There is no project with that id.' }, 404)
      /* Protocol 2.159.0: a space's summary, the person's edit as anyone's (`spaceSummary.ts`). */
      const describe = describeEditIn(body)
      if (describe) return json(spacesEdited(project, describe))
      const edit = spaceEditIn(body)
      if (!edit) return json({ error: 'One change at a time: create, rename, move, remove or describe, each with its path.' }, 400)
      /* Every new space says what it provides: the protocol's one check, before anything is made. */
      const summaryWhy = 'create' in edit ? summaryRefusal(edit.create.summary) : null
      if (summaryWhy) return json({ outcome: 'declined', why: summaryWhy, path: null, tree: [] })
      return json('create' in edit ? createdWithKehikko(deps, project, edit, (body.create as Record<string, unknown>).kehikko) : spacesEdited(project, edit))
    },

    /*
     * The marks people have put on this project's refs, for `context.dispositions`.
     *
     * Read by the page on a project switch and whenever it is told one changed;
     * the page composes them into the context every framed module is sent. A
     * file that will not read is answered as no marks — the context is what
     * modules draw from, and a broken file is not a reason to draw nothing —
     * and a write to it is refused instead, in `setDisposition`.
     */
    dispositions: (_request, url) => {
      const asked = Number(url.searchParams.get('project') ?? '')
      const project = Number.isInteger(asked) ? projectById(db, asked) : null
      if (!project) return json({ error: 'There is no project with that id.' }, 404)
      return json({ dispositions: marksOf(project.path) })
    },
  })
}
