/**
 * What the door remembers between calls, to keep its paces: when each conversation last changed
 * an arrangement (`arrange_modules`, `ARRANGE_PER_MINUTE`), when an agent last jumped the view
 * (`jump`, `paceRefusal` in `src/shared/jump.ts`), and when links between spaces were changed
 * (an agent's `spaces.link` from a module's server, `answers/spaceMap.ts`: per conversation and per project).
 *
 * A request's `Door` is built afresh for every call, so what has to outlive one call is made once,
 * where the door is set up — `server.ts` makes one of these when it starts and hands it to every
 * request — and never kept at module level, where two doors (a test's and another's) would share it.
 */
export interface DoorPaces {
  /** When each caller's recent `arrange_modules` changes were made. */
  arranges: Map<string, number[]>
  /** When an agent last jumped the view, under key 0: one screen, one key. */
  jumps: Map<number, number>
  /** When each conversation (`session:<id>`) and project (`project:<id>`) changed links between spaces. */
  links: Map<string, number[]>
  /** When each conversation (`session:<id>`) and project (`project:<id>`) swapped a space's kehikko (`edit_space` swap). */
  swaps: Map<string, number[]>
}

export function doorPaces(): DoorPaces {
  return { arranges: new Map(), jumps: new Map(), links: new Map(), swaps: new Map() }
}
