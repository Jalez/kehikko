import { isHostEntry, isHostQuestion } from './hostIds.ts'
import { TRACKER_NOTICES_MODULE } from './trackerNotices.ts'

/**
 * An agent clearing items from the person's Inbox, in the two narrow ways the person allowed — the words
 * and rules both halves share. The record and the acts are `server/inbox/clearing.ts`.
 *
 *  - `close_my_items`: a conversation puts away the items ITS OWN conversation raised — the entry's
 *    `session` is the conversation the call's place token names, its module the token's module — and
 *    nothing else. An `inbox_moves` act `closed by its conversation`; Earlier says it; the host's own item
 *    "<agent> closed N items it raised" carries Undo.
 *  - `propose_clearing`: for anything else, a conversation only proposes. The host files ONE item of its
 *    own (`proposal:<n>`, in `HOST_QUESTIONS`) with Clear them / Keep them; only the person's press clears.
 *
 * A key names an item as `read_inbox` prints it: `<module>/<item id>` (a module id holds no `/`).
 */

/** The host's own list these are said in (`HOST_LISTS`). */
export const CLEARING_MODULE = 'kehikko.clearing'
/** Who the host's items are by. */
export const CLEARING_BY = 'Kehikot'

export const CLEARING_LIMITS = {
  /** Items one proposal may name. */
  IDS: 50,
  /** A proposal's `why`, in characters. */
  WHY: 200,
  /** Open proposals per conversation: a second call adds its items to the open one (#746). */
  OPEN_PER_CONVERSATION: 1,
  /** Proposals per project in an hour. */
  PER_HOUR: 5,
  HOUR_MS: 60 * 60 * 1000,
  /** How long the host's "closed" / "cleared" item (with its Undo) stays in the Inbox. */
  UNDO_MS: 24 * 60 * 60 * 1000,
} as const

/** The acts in an entry's timeline (`inbox_moves.act`): what Earlier reads. */
export const CLEARING_ACTS = {
  retired: 'retired by its parent',
  closed: 'closed by its conversation',
  cleared: 'cleared on a proposal',
  /** A needs-decision item put away by the host because its conversation started a new turn: it got its answer (`server/inbox/wentOn.ts`). */
  wentOn: 'answered: its conversation went on',
  back: 'brought back',
} as const
export type ClearingAct = (typeof CLEARING_ACTS)[keyof typeof CLEARING_ACTS]
export const isClearingAct = (act: string | null | undefined): act is Exclude<ClearingAct, typeof CLEARING_ACTS.back> =>
  act === CLEARING_ACTS.retired || act === CLEARING_ACTS.closed || act === CLEARING_ACTS.cleared || act === CLEARING_ACTS.wentOn

/** The choices of a proposal, exactly. */
export const CLEARING_CHOICES = { yes: 'Clear them', no: 'Keep them' } as const

/**
 * Whether an item may be put away by an agent's clearing (a proposal the person accepts, or its Undo): any module's, and
 * of the host's own only the tracker notices (#785) — what the person would dismiss by hand, one by one, otherwise. Never
 * a question of the host's, its proposals or its other lists.
 */
export const clearable = (entry: { module: string; origin?: string }): boolean => !isHostEntry(entry) || entry.module === TRACKER_NOTICES_MODULE

/** A key as `read_inbox` prints it. */
export const keyText = (one: { module: string; id: string }): string => `${one.module}/${one.id}`

/** A key an agent passed, or null: `<module>/<item id>`, split at the first `/`. */
export function keyOf(text: unknown): { module: string; id: string } | null {
  if (typeof text !== 'string' || text.length > 64 + 1 + 128) return null
  const at = text.indexOf('/')
  if (at <= 0 || at === text.length - 1) return null
  const module = text.slice(0, at)
  const id = text.slice(at + 1)
  return module.length <= 64 && id.length <= 128 ? { module, id } : null
}

/** Text an agent wrote, as text: one line, nothing unseen, clipped. Never markup: the host and the Inbox draw it as text. */
export function plainText(text: string, max: number): string {
  const one = text.replace(/[\p{C}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

/** The item id the host files a record under. */
export const proposalId = (record: number): string => `proposal:${record}`
export const closedId = (record: number): string => `closed:${record}`
export const clearedId = (record: number): string => `cleared:${record}`

/** The record an item of the host's list stands for, or null. */
export function recordOf(id: string): { kind: 'proposal' | 'closed' | 'cleared'; record: number } | null {
  const found = /^(proposal|closed|cleared):([1-9]\d{0,14})$/.exec(id)
  return found ? { kind: found[1] as 'proposal' | 'closed' | 'cleared', record: Number(found[2]) } : null
}

/**
 * The line an Inbox page shows under one of these host items, with Undo (`inbox.undo`): only what a
 * conversation closed or a proposal cleared, and only the host's own (`isHostQuestion(…, 'undo')`).
 */
export const clearingAfter = (entry: { module: string; id: string; origin?: string }): { said: string; undo: boolean } | undefined =>
  entry.module === CLEARING_MODULE && isHostQuestion(entry, 'undo') ? { said: 'Put away from your Inbox. Undo shows them again.', undo: true } : undefined

/** An Earlier row of an item an agent put away, in words: how and who (`by`, the agent's registered name). */
export const clearedWords = (act: string | undefined, by: string | undefined): string =>
  act === CLEARING_ACTS.retired ? `retired by its parent (${by || 'an agent'})` :
  act === CLEARING_ACTS.cleared
    ? `cleared: ${by || 'an agent'} proposed it, you accepted`
    : act === CLEARING_ACTS.wentOn
      ? 'answered: its conversation started a new turn'
      : `closed by its own conversation (${by || 'an agent'})`

/** "1 item", "6 items". */
export const itemsWord = (n: number): string => `${n} item${n === 1 ? '' : 's'}`
