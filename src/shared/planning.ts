/** What Plan sub-spaces and Organize ask of a space's conversation (`orchestrator.ts` says it under the same name). */
export type SubSpacesAsk = 'plan' | 'organize'

/**
 * A request in hand to a space's conversation: the person pressed Plan sub-spaces or Organize in the space's header
 * and its conversation has not proposed a shape yet (`server/agents/orchestrator/planning.ts`). Held by the server, so
 * every page shows it and a reload keeps it; it ends when the conversation has proposed (its turn after reading the
 * request ended), when the person cancels it, or when it fails. The same at Root (`[]`) and at every depth, for both
 * kinds of request.
 */
export interface PlanningLine {
  /** The space, by its path of ids (`[]`: Root). */
  space: string[]
  kind: SubSpacesAsk
  /** When it was asked (ms since the epoch). */
  at: number
}

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((one, at) => one === b[at])

/** The request in hand in this space, if there is one. */
export const planningIn = (lines: readonly PlanningLine[] | undefined, space: readonly string[]): PlanningLine | null => lines?.find((one) => same(one.space, space)) ?? null

/** The words of a request in hand, on the page and to the conversation it went to. */
export const PLANNING_WORDS = {
  /** The control while it is in hand: busy, with the cancel button beside it. */
  busy: (kind: SubSpacesAsk) => (kind === 'plan' ? 'Planning sub-spaces…' : 'Organizing sub-spaces…'),
  /** Its accessible name, with the space. */
  busyLabel: (kind: SubSpacesAsk, name: string) => (kind === 'plan' ? `Planning sub-spaces for ${name}…` : `Organizing ${name}’s sub-spaces…`),
  busyAbout: (kind: SubSpacesAsk, name: string) =>
    `${name}’s conversation was asked to ${kind === 'plan' ? 'propose sub-spaces' : 'put its sub-spaces in order'}. This ends when it has proposed a shape.`,
  /** The cancel button's tooltip and accessible name. */
  cancel: (kind: SubSpacesAsk) => (kind === 'plan' ? 'Cancel planning' : 'Cancel organizing'),
  cancelling: 'Cancelling…',
  /** What the person is told after Cancel. */
  withdrawn: (name: string) => `Cancelled. ${name}’s conversation had not read the request yet, so it was taken back.`,
  toldCancelled: (name: string) => `Cancelled. ${name}’s conversation had read the request, so it was told you cancelled it.`,
  notToldCancelled: (why: string) => `Cancelled here, but its conversation could not be told: ${why}`,
  notLive: (name: string) => `Cancelled here. The conversation started for it is not in ${name} yet, so it could not be told.`,
  nothing: 'Nothing is being planned in that space now.',
  /** What the conversation is told when the person cancels a request it already read: the same way it was asked. */
  cancelledTold: (kind: SubSpacesAsk, name: string) =>
    `⟦Sub-spaces · cancelled⟧ The person cancelled their ${kind === 'plan' ? 'Plan sub-spaces' : 'Organize'} request for ${name}. Stop working on it: propose nothing and change nothing for it.`,
} as const
