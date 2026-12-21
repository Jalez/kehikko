import { trackerScopeOf } from 'kehikot-module-protocol'

/**
 * Which refs a call is about (protocol 2.137.0): these `refs`, or a `space` and every space under it, at any depth
 * (`refsOf`); `space: []` is Root, the whole project, including each listed source's recent items. `agent`: a
 * question held to `Asker` named the refs, so they are read only among the project's own sources and not kept as a
 * module's are.
 */
export type Scope = { refs: string[]; agent?: true } | { space: readonly string[] }

/** Whether a scope is Root's: the whole project. */
export const wholeProject = (scope: Scope): boolean => 'space' in scope && scope.space.length === 0

/** The one scope a tracker call's parameters name (`trackerScopeOf`: `epic` is a space, `project` is Root). */
export function scopeOfParams(params: { refs?: readonly string[]; space?: readonly string[]; epic?: string; project?: true }): Scope {
  return trackerScopeOf(params)
}
