import type { FilterChoice, ModuleScope } from 'kehikot-module-protocol'

import type { FramedModule } from './registry.ts'
import type { Covers } from './reveal.ts'

/**
 * One module's page, as the frames layer (`canvas/Frames.tsx`) is told to draw it, and the
 * rectangle it is drawn in. Here rather than in the layer because the rules that work it out
 * (`rects.ts`, `switching.ts`) read it and draw nothing.
 */

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Framing {
  module: FramedModule
  /**
   * Counts the restarts the host has done to this module while its frame stayed
   * mounted. In the key, so each one is a new document from the new server —
   * see `restarted` in `host/standing.ts`.
   */
  generation: number
  /** Where its container's body is, or `null` if that container is not on screen. */
  rect: Rect | null
  /** On the open canvas, greeted, and answering. Anything else is hidden. */
  shown: boolean
  /**
   * Under the container's loading cover after a context change (protocol
   * 2.84.0): not drawn and not pressable, but still told it is visible — it is
   * drawing what it was asked for, and a page told it is hidden may wait.
   */
  veiled?: boolean
  /** Its module is on no container of the open kehikko: kept, hidden, and not re-pointed. */
  away: boolean
  /** Whatever the host keeps for this module, carried into its greeting. */
  state: string | null
  /** Whether this container is pinned, and stops hearing about the canvas. */
  pinned: boolean
  /** What this kehikko has to say to this module, composed by the host. */
  prompt: string | null
  /**
   * Which of the filters this module offered are chosen for this container.
   *
   * Reconciled against what the module is offering right now before it gets
   * here — see `shared/filters.ts` — so a module is never told about a group or
   * an option it does not currently have.
   */
  filters: FilterChoice
  /**
   * What this container is told in `context.scope` (protocol 2.29.0): its
   * scope, the person's pick or its module's default, and `project` on "All
   * epics" for one at Epic or Part. See `scopeToTell` in `shared/scope.ts`.
   */
  scope: ModuleScope
  /**
   * For a module that says `reveal: 'over'` (protocol 2.42.0), which of its
   * container's rows reveal OVER its page in focus mode; `null` for one that is
   * pushed. The page is told what they cover (`kehikot.covered`) and is never
   * resized for them. See `host/reveal.ts`.
   */
  covers: Covers | null
  /**
   * The instance slot it is shown in (protocol 2.133.0, `instanceSlot`): the project and the space. A
   * switch glides a page only between two kehikot of one slot (`host/glide.ts`). Absent: unknown.
   */
  slot?: string | null
}
