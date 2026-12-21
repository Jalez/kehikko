import type { Pressed } from '../../src/shared/header.ts'
import { frameFactsIn, type FrameFacts } from '../../src/shared/frameReload.ts'
import type { Told } from '../../src/shared/jump.ts'
import { PAGE_SAYS, type PageSays } from '../../src/shared/pageSpare.ts'

/**
 * A page's answer to an order: a press's; for a jump, who was told of a step (`jump`); and about a
 * frame, what the page knows of it and, for a reload, how long its new document took to answer
 * (null: it has not).
 */
/** `held`: the page rests while hidden, and gets the order when it is back (`heldOrders.ts`); `why` says so. */
export type Came = Pressed & { told?: Told[]; ignored?: boolean; frame?: FrameFacts; reloaded?: { ms: number | null }; says?: PageSays; held?: boolean }

/**
 * The two routes the page reaches, and the two things the MCP door is given.
 *
 * `POST /host/headers` `{ page, kehikko, at?, headers, location?, address? }` and
 * `POST /host/pressed` `{ page, id, ok, why }`. Anything that is not this
 * host's own page was refused before it got here (`guard.ts`).
 */
/** An answer about a frame (`Came`). What does not parse is none. */
export function aboutFrame(body: Record<string, unknown>): Pick<Came, 'frame' | 'reloaded' | 'says'> {
  const frame = frameFactsIn(body.frame)
  const ms = typeof body.reloaded === 'object' && body.reloaded !== null ? (body.reloaded as { ms?: unknown }).ms : undefined
  const reloaded = ms === null || (typeof ms === 'number' && Number.isFinite(ms) && ms >= 0) ? { ms } : null
  const says = PAGE_SAYS.find((one) => one === body.says)
  return { ...(frame && { frame }), ...(reloaded && { reloaded }), ...(says && { says }) }
}
