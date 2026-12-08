import { MODULE_SCOPES, REFRESH_EVERY_MAX, REFRESH_EVERY_MIN, instanceKey, readInstanceKey, type ModuleScope } from 'kehikot-module-protocol'

import type { Placement } from './canvases.ts'
import { keyOf } from './spaces.ts'

/**
 * Module instances belong to the SPACE, not the kehikko (protocol 2.133.0); the page's and the server's
 * shared rules. A kehikko holds a container's ARRANGEMENT — position, size, folded, picked out, pinned, its
 * prompt. What else a container had is its instance's, (project, space, module): what the module kept
 * (`state.set`), and its VIEW — filters, scope, version, refresh — which the person set and which follows
 * the space whatever kehikko shows it. The store is `server/projects/instanceState.ts`.
 */

/** How a module's container is set up in a space: the placement's fields that follow the space. */
export interface InstanceView {
  filters: Record<string, string | string[]>
  refreshEvery: number | null
  version: string | null
  scope: ModuleScope | null
}

/** One module's instances, by `instanceSlot`: what it kept (`null`: nothing yet), and its view (`null`: none set). */
export type InstancesOf = Readonly<Record<string, { state: string | null; view: InstanceView | null }>>

/** A view out of anything: what does not read is the field's default. Pure. */
export function instanceView(value: unknown): InstanceView {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const filters: Record<string, string | string[]> = {}
  if (raw.filters && typeof raw.filters === 'object' && !Array.isArray(raw.filters)) {
    for (const [group, choice] of Object.entries(raw.filters as Record<string, unknown>)) {
      if (typeof choice === 'string') filters[group] = choice
      else if (Array.isArray(choice) && choice.every((one) => typeof one === 'string')) filters[group] = choice as string[]
    }
  }
  const every = raw.refreshEvery
  return {
    filters,
    refreshEvery: typeof every === 'number' && Number.isInteger(every) && every >= REFRESH_EVERY_MIN && every <= REFRESH_EVERY_MAX ? every : null,
    version: typeof raw.version === 'string' && raw.version.length <= 64 ? raw.version : null,
    scope: typeof raw.scope === 'string' && (MODULE_SCOPES as readonly string[]).includes(raw.scope) ? (raw.scope as ModuleScope) : null,
  }
}

/** The view a placement carries. Pure. */
export function viewOfPlacement(placement: Pick<Placement, 'filters' | 'refreshEvery' | 'version' | 'scope'>): InstanceView {
  return instanceView({ filters: placement.filters, refreshEvery: placement.refreshEvery, version: placement.version, scope: placement.scope })
}

/** Whether two views say the same. Pure. */
export function sameView(a: InstanceView, b: InstanceView): boolean {
  return JSON.stringify(instanceView(a)) === JSON.stringify(instanceView(b))
}

/** How a module's instances are told apart across projects: the project's row id and the space's key. */
export function instanceSlot(project: number, space: readonly string[] | string): string {
  return `${project}|${typeof space === 'string' ? space : keyOf(space)}`
}

/** The space ids a context stands in, as an instance is keyed: its space's path, `[]` for the root. */
export function instanceSpaceOf(context: { space?: { path: readonly { id: string }[] } | null } | null | undefined): string[] {
  return (context?.space?.path ?? []).map((step) => step.id)
}

/** What a page is told as `context.instance`. Pure. */
export function instanceFor(space: readonly string[], module: string): { key: string; space: string[]; module: string } {
  return { key: instanceKey(space, module), space: [...space], module }
}

/**
 * The space a `state.set` is filed for: the instance it names when it is this module's, else the one its
 * frame stands in (from the page), else none — a write from a client before 2.133.0 on a host page that
 * did not say, kept per container as before. A module names its own instances and nobody else's.
 */
export function instanceSpaceForWrite(module: string, named: unknown, standing: unknown): string | null {
  for (const key of [named, standing]) {
    const read = readInstanceKey(key)
    if (read && read.module === module) return keyOf(read.space)
  }
  return null
}

/**
 * The placements of the kehikko a space shows, with each container's view from the space's instance where
 * it has one: what the person sees in that space, whatever kehikko arranges it. Pure; the same array when
 * nothing differs.
 */
export function withInstanceViews(placements: readonly Placement[], viewOf: (module: string) => InstanceView | null): Placement[] {
  let changed = false
  const out = placements.map((placement) => {
    const view = viewOf(placement.i)
    if (!view || sameView(view, viewOfPlacement(placement))) return placement
    changed = true
    return { ...placement, filters: view.filters, refreshEvery: view.refreshEvery, version: view.version, scope: view.scope }
  })
  return changed ? out : (placements as Placement[])
}

/** The modules whose view differs between two arrangements of the same kehikko: what to keep for the space. */
export function viewsChanged(before: readonly Placement[], after: readonly Placement[]): { module: string; view: InstanceView }[] {
  const was = new Map(before.map((placement) => [placement.i, viewOfPlacement(placement)]))
  const out: { module: string; view: InstanceView }[] = []
  for (const placement of after) {
    const view = viewOfPlacement(placement)
    const old = was.get(placement.i)
    if (old && !sameView(old, view)) out.push({ module: placement.i, view })
  }
  return out
}
