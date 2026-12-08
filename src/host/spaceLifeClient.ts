/**
 * The page's way to the deleted spaces of a project (`server/projects/spaceLifecycle.ts`): the list under "Deleted",
 * the preview of what is filed under one, Restore, and Delete permanently. The two writes are the page's alone
 * (`PAGE_ONLY`), on the person's press in the space picker.
 */

export interface DeletedSpace {
  path: string[]
  name: string
  at: number
  parentGone: boolean
  under: number
}

export type LifeDone = { ok: true; path: string[] | null } | { ok: false; why: string }

export interface SpaceLifeDoor {
  deleted(project: number): Promise<DeletedSpace[]>
  /** The sentence the first press of Delete permanently… shows: what goes for good, and what modules keep. */
  purgePreview(project: number, path: readonly string[]): Promise<string | null>
  restore(project: number, path: readonly string[]): Promise<LifeDone>
  purge(project: number, path: readonly string[]): Promise<LifeDone>
}

const SILENT = 'Kehikot did not answer. Try again in a moment.'

async function post(route: string, project: number, path: readonly string[]): Promise<LifeDone> {
  try {
    const response = await fetch(route, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project, path }) })
    const body = (await response.json().catch(() => null)) as { outcome?: string; why?: string; path?: string[] | null; error?: string } | null
    if (!response.ok || !body) return { ok: false, why: body?.error ?? SILENT }
    return body.outcome === 'changed' ? { ok: true, path: body.path ?? null } : { ok: false, why: body.why || SILENT }
  } catch {
    return { ok: false, why: SILENT }
  }
}

const isDeleted = (one: unknown): one is DeletedSpace => {
  const said = one as Partial<DeletedSpace> | null
  return !!said && Array.isArray(said.path) && said.path.every((id) => typeof id === 'string') && typeof said.name === 'string' && typeof said.at === 'number'
}

export const spaceLifeDoor: SpaceLifeDoor = {
  async deleted(project) {
    try {
      const response = await fetch(`/host/spaces/deleted?project=${project}`, { cache: 'no-store' })
      const body = (await response.json()) as { deleted?: unknown }
      return Array.isArray(body.deleted) ? body.deleted.filter(isDeleted).map((one) => ({ ...one, parentGone: one.parentGone === true, under: Number(one.under) || 0 })) : []
    } catch {
      return []
    }
  },
  async purgePreview(project, path) {
    try {
      const response = await fetch(`/host/spaces/preview?project=${project}&path=${encodeURIComponent(path.join('/'))}`, { cache: 'no-store' })
      const body = (await response.json()) as { purge?: unknown }
      return response.ok && typeof body.purge === 'string' ? body.purge : null
    } catch {
      return null
    }
  },
  restore: (project, path) => post('/host/spaces/restore', project, path),
  purge: (project, path) => post('/host/spaces/purge', project, path),
}
