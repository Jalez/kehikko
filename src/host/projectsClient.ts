import { LIMITS, dispositionSchema, partsSetResult, trackerRefreshResult, trackerSourceSchema, type Disposition, type PartsSetResult, type TrackerRefreshResult, spaceTreeSchema } from 'kehikot-module-protocol'
import type { PartsEdit } from '../shared/parts.ts'
import { trackerEditedSchema, trackerListingSchema, type TrackerEdit, type TrackerEdited } from '../shared/trackerSources.ts'
import { z } from 'zod'
import { readSinceSchema, SINCE_SHOWN } from '../shared/trackerAge.ts'
import { baseBranchSchema, epicSchema, listingSchema, projectSchema, type BaseBranch, type BaseBranchSet, type Epic, type Epics, type Listing, type Located, type Project, type TrackerState } from '../shared/projects.ts'

/** The page's requests about projects, their spaces and what their trackers hold. The shapes are `projects.ts`. */

/** Tell the host the person has been told a project was followed, so it is not said again. */
export async function sayFollowed(id: number): Promise<void> {
  await fetch('/host/projects/followed', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  }).catch(() => undefined)
}

/**
 * Point a project whose folder is gone at where it went. The host checks that
 * the folder carries the project's own id; `anyway` is the person's second step
 * for a project that never had one, and only when the host offered it.
 */
export async function locateProject(id: number, path: string, anyway = false): Promise<Located> {
  const response = await fetch('/host/projects/locate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, path, anyway }),
  })
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: unknown; anyway?: unknown } | null
    return {
      ok: false,
      why: typeof body?.error === 'string' ? body.error : `Kehikot answered with error ${response.status}`,
      anyway: body?.anyway === true,
    }
  }
  return { ok: true, project: z.object({ project: projectSchema }).parse(await response.json()).project }
}

/**
 * Put a project's `.kehikot/` into its history, or take it out again.
 *
 * The whole project comes back, re-read from disk, so a caller replaces its row
 * rather than patching the field it just sent. See the route.
 */
export async function shareProject(id: number, shared: boolean): Promise<Project> {
  const response = await fetch('/host/projects', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, shared }),
  })
  if (!response.ok) throw new Error(await reason(response))
  return z.object({ project: projectSchema }).parse(await response.json()).project
}

export async function fetchProjects(signal?: AbortSignal): Promise<Project[]> {
  const response = await fetch('/host/projects', { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  return z.object({ projects: z.array(projectSchema) }).parse(await response.json()).projects
}

/**
 * Stop holding a folder as a project. Nothing on disk is touched.
 *
 * The count that comes back is how many kehikot went with it — the one thing
 * this does destroy, and the reason the control is armed rather than pressed.
 * See `forgetProject` on the server, and the paragraph there about why erasing
 * `.kehikot/` is deliberately not what this word does now that papers are in it.
 */
export async function forgetProject(id: number): Promise<{ project: Project; canvases: number }> {
  const response = await fetch('/host/projects', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id }),
  })
  if (!response.ok) throw new Error(await reason(response))
  return z.object({ project: projectSchema, canvases: z.number().int() }).parse(await response.json())
}

/** Add a folder as a project. The server decides whether the folder is one. */
export async function addProject(path: string, name?: string): Promise<Project> {
  const response = await fetch('/host/projects', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ path, name }),
  })
  if (!response.ok) throw new Error(await reason(response))
  return z.object({ project: projectSchema }).parse(await response.json()).project
}

/**
 * What is inside one folder.
 *
 * `path` is what the person walked to and is sent back verbatim; the server
 * resolves it, contains it, and refuses it if it leaves the roots. The page
 * never decides where it may look — see the four rules in `server/projects/folders.ts`.
 */
export async function fetchFolders(path: string | null, signal?: AbortSignal): Promise<Listing> {
  const where = path ? `?path=${encodeURIComponent(path)}` : ''
  const response = await fetch(`/host/folders${where}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  return z.object({ listing: listingSchema }).parse(await response.json()).listing
}

/** One edit of the project's spaces (`POST /host/spaces`): the server's answer, a refusal included. */
export async function editSpaces(
  project: number,
  edit: object,
): Promise<{ outcome: string; why: string; path: string[] | null; kehikko?: { id: number; key: string; name: string } | null }> {
  const response = await fetch('/host/spaces', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project, ...edit }),
  })
  if (!response.ok) throw new Error(await reason(response))
  return z
    .object({
      outcome: z.string(),
      why: z.string().default(''),
      path: z.array(z.string()).nullable().default(null),
      /* A new space's own kehikko (`server/projects/newSpaceKehikko.ts`). */
      kehikko: z.object({ id: z.number(), key: z.string(), name: z.string() }).nullable().optional().catch(null),
    })
    .parse(await response.json())
}

export async function fetchEpics(project: number, signal?: AbortSignal): Promise<Epics> {
  const response = await fetch(`/host/epics?project=${project}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  return z
    .object({ holds: z.boolean(), epics: z.array(epicSchema), spaces: spaceTreeSchema.optional().catch(undefined) })
    .parse(await response.json())
}

/**
 * The marks people have put on a project's refs — `context.dispositions`.
 *
 * Parsed with the protocol's own schema, so what reaches the context is what a
 * module is promised. Not cached, for `fetchEpics`' reason: a file somebody can
 * edit by hand is read when the page has a reason to read it, which is a
 * project switch or the server saying a mark changed.
 */
export async function fetchDispositions(project: number, signal?: AbortSignal): Promise<Disposition[]> {
  const response = await fetch(`/host/dispositions?project=${project}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  return z
    .object({ dispositions: z.array(dispositionSchema).max(LIMITS.DISPOSITIONS) })
    .parse(await response.json()).dispositions
}

export async function fetchTracker(project: number, signal?: AbortSignal): Promise<TrackerState> {
  const response = await fetch(`/host/tracker?project=${project}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  const read = z
    .object({
      at: z.string().datetime({ offset: true }).nullable(),
      fullAt: z.string().datetime({ offset: true }).nullable().optional(),
      since: z.array(readSinceSchema).max(SINCE_SHOWN).optional(),
      sinceCount: z.number().int().min(0).optional(),
      refreshing: z.boolean(),
      sources: z.array(trackerSourceSchema).max(LIMITS.TRACKER_SOURCES),
      listing: trackerListingSchema.optional(),
    })
    .parse(await response.json())
  return { ...read, project }
}

/** One project's base branch: what is set, origin's default, and the one in force. */
export async function fetchBaseBranch(project: number, signal?: AbortSignal): Promise<BaseBranch> {
  const response = await fetch(`/host/base-branch?project=${project}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  return baseBranchSchema.parse(await response.json())
}

/**
 * Set one project's base branch, or with null go back to origin's default.
 * The host checks the branch is on origin first; a refusal is its sentence.
 */
export async function setBaseBranch(project: number, branch: string | null): Promise<BaseBranchSet> {
  const response = await fetch('/host/base-branch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project, branch }),
  })
  if (!response.ok) throw new Error(await reason(response))
  const body = z
    .union([
      baseBranchSchema.extend({ ok: z.literal(true), said: z.string() }),
      z.object({ ok: z.literal(false), why: z.string() }),
    ])
    .parse(await response.json())
  if (!body.ok) return body
  return { ok: true, said: body.said, base: { set: body.set, origin: body.origin, branch: body.branch } }
}

/**
 * One edit of the project's tracker sources, or a "Check" of one before it is
 * added. Answered with a sentence, and the sources as they now stand.
 */
export async function editTrackers(project: number, edit: TrackerEdit): Promise<TrackerEdited> {
  const response = await fetch('/host/trackers', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project, edit }),
  })
  if (!response.ok) throw new Error(await reason(response))
  return trackerEditedSchema.parse(await response.json())
}

/** "Refresh all": read every source of the project again. Answers when the read lands. */
export async function refreshTracker(project: number): Promise<TrackerRefreshResult> {
  const response = await fetch('/host/tracker/refresh', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project }),
  })
  if (!response.ok) throw new Error(await reason(response))
  return trackerRefreshResult.parse(await response.json())
}

/**
 * Make one edit of an epic's list of parts: add, rename, move or remove.
 *
 * The body is the protocol's own `parts.set`, so the picker asks for exactly
 * what a module may ask for and is answered by the same writer (`editParts`
 * in `server/projects/holdings.ts`). The answer is the protocol's result — `changed`,
 * `unchanged`, `declined` with a sentence, `no-such-part` — and the epic's
 * row as the server now reads it, which the caller puts in place of the one
 * it has rather than patching in what it sent, for `retitleEpic`'s reason.
 */
export async function editParts(project: number, epic: string, edit: PartsEdit): Promise<{ result: PartsSetResult; epic: Epic | null }> {
  const response = await fetch('/host/parts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project, epic, ...edit }),
  })
  if (!response.ok) throw new Error(await reason(response))
  return z.object({ result: partsSetResult, epic: epicSchema.nullable() }).parse(await response.json())
}

/**
 * Change what one epic is called. Its slug does not move.
 *
 * The distinction is the whole of this function and it is why it is not called
 * `renameEpic`. A title is a label in one field of one file. A slug is the
 * identity: it is on `projects.epic`, it is what every framed module is told in
 * `kehikot.context.epic`, and the modules key their own material by it — a
 * record in `journeys.json`, a file per epic in `checklist/`, a whole directory
 * under `paper/`. Changing that is a migration across programs this host cannot
 * see inside, and `retitleEpic` in `server/projects/holdings.ts` says at length why it
 * is deliberately not offered.
 *
 * The epic comes back as the server re-read it, so a caller replaces its row
 * rather than patching in the title it just sent — the same decision
 * `shareProject` makes, for the same reason: the file is one a person can also
 * edit by hand.
 */
export async function retitleEpic(project: number, slug: string, title: string): Promise<Epic> {
  const response = await fetch('/host/epics', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project, slug, title }),
  })
  if (!response.ok) throw new Error(await reason(response))
  return z.object({ epic: epicSchema }).parse(await response.json()).epic
}

/**
 * Make a new epic in one project: a file that did not exist.
 *
 * The slug is sent as the page shows it — derived by `slugFrom` in `epics.ts`
 * unless the person edited it — and NOT checked here. The server's `createEpic`
 * is the one rule about what a slug and a title may be, and its sentence is
 * what the error line shows when it refuses; a check on this side would be a second
 * copy of that rule, and the copy nobody tests against a real file is the one
 * that drifts. See `src/shared/epics.ts`.
 *
 * The epic comes back as the server wrote and re-read it, for the reason
 * `retitleEpic` gives. `madeDirectory` says whether `.kehikot/host/epics` had to be
 * created, which is worth a sentence to a person whose thesis folder just
 * gained a `.kehikot/`.
 */
export async function createEpic(
  project: number,
  slug: string,
  title: string,
): Promise<{ epic: Epic; madeDirectory: boolean }> {
  const response = await fetch('/host/epics', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project, slug, title }),
  })
  if (!response.ok) throw new Error(await reason(response))
  return z.object({ epic: epicSchema, madeDirectory: z.boolean() }).parse(await response.json())
}

/**
 * Delete one epic's file from a project. What modules filed under its slug
 * stays — see `deleteEpic` in `server/projects/holdings.ts`.
 */
export async function deleteEpic(project: number, slug: string): Promise<void> {
  const response = await fetch('/host/epics', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project, slug }),
  })
  if (!response.ok) throw new Error(await reason(response))
}

async function reason(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null
  if (body && typeof body.error === 'string') return body.error
  return `Kehikot answered with error ${response.status}`
}
