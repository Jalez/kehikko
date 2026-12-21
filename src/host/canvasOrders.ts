import type { PageSays } from '@/shared/pageSpare.ts'
import { LIMITS, isWebAddress, type FooterItem, type HeaderItem, type SharedAddress, type SharedLocation } from 'kehikot-module-protocol'
import { REASON_MOST, type FrameFacts } from '../shared/frameReload.ts'
import type { Told } from '../shared/jump.ts'
import { pageId } from './pageId.ts'

/**
 * One press an agent asked for, as the server hands it to the page that is to
 * make it: which module on which kehikko, which item, and the option or the
 * state wanted. `id` is the server's, and comes back with the answer.
 */
export interface PressOrder {
  id: string
  kehikko: number
  module: string
  item: string
  value?: string | boolean
  /** Protocol 2.38.0: `footer` for an item of the module's footer; absent for one of its header. */
  place?: 'footer'
  /** Protocol 2.46.0: the text to submit in a footer field. */
  text?: string
}

/**
 * A press order off the stream, or `null` for anything that is not one — and
 * for one addressed to another page. The server sends an order only down the
 * streams of the page it chose; the check here is the page not taking that on
 * trust.
 */
export function pressOrderIn(value: unknown, page: string = pageId()): PressOrder | null {
  if (typeof value !== 'object' || value === null) return null
  const said = value as Record<string, unknown>
  const short = (one: unknown): one is string => typeof one === 'string' && one.length > 0 && one.length <= 64
  if (said.page !== page) return null
  if (!short(said.id) || !short(said.module) || !short(said.item)) return null
  if (typeof said.kehikko !== 'number' || !Number.isInteger(said.kehikko) || said.kehikko <= 0) return null
  if (said.value !== undefined && typeof said.value !== 'boolean' && !short(said.value)) return null
  if (said.text !== undefined && (typeof said.text !== 'string' || said.text.length > LIMITS.FOOTER_INPUT)) return null
  return {
    id: said.id,
    kehikko: said.kehikko,
    module: said.module,
    item: said.item,
    ...(said.value === undefined ? {} : { value: said.value }),
    ...(said.place === 'footer' ? { place: 'footer' as const } : {}),
    ...(said.place === 'footer' && typeof said.text === 'string' ? { text: said.text } : {}),
  }
}

/**
 * A web address an agent asked to have shown on a kehikko (protocol 2.16.0),
 * as the server hands it to the page that is to show it. `id` comes back with
 * the answer, through `answerPress`.
 */
export interface AddressOrder {
  id: string
  kehikko: number
  url: string
  title?: string
}

/**
 * An address order off the stream, or `null` for anything that is not one —
 * for one addressed to another page, and for an address the protocol would not
 * take. Checked here again rather than taken on the server's word.
 */
export function addressOrderIn(value: unknown, page: string = pageId()): AddressOrder | null {
  if (typeof value !== 'object' || value === null) return null
  const said = value as Record<string, unknown>
  if (said.page !== page) return null
  if (typeof said.id !== 'string' || !said.id || said.id.length > 64) return null
  if (typeof said.kehikko !== 'number' || !Number.isInteger(said.kehikko) || said.kehikko <= 0) return null
  if (!isWebAddress(said.url)) return null
  if (said.title !== undefined && (typeof said.title !== 'string' || !said.title.trim() || said.title.length > LIMITS.TITLE)) return null
  return { id: said.id, kehikko: said.kehikko, url: said.url, ...(said.title === undefined ? {} : { title: said.title.trim() }) }
}

/**
 * Tell the server what each module on the open kehikko has declared for its
 * header.
 *
 * The declarations live in this page — a module says them to the frame it is
 * in — and the host's MCP door is on the server. This is how the door comes
 * to list a container's items in `read_canvas` and to judge a `press_item`
 * before anything is pressed. The whole map every time, like a declaration
 * itself: it replaces what this page said before. See `server/page/headers.ts`.
 *
 * Failures are swallowed, for `reportOpen`'s reason: a post that did not land
 * costs an agent a refusal it can act on.
 */
export function postHeaders(
  kehikko: number,
  headers: Readonly<Record<string, readonly HeaderItem[]>>,
  /* Where in a change's code somebody is pointing on it (protocol 2.13.0), so
     `read_canvas` can say it. The same posting, because it is the same kind of
     fact: about this page's screen, held per page, gone with the process. */
  location: SharedLocation | null = null,
  /* The last web address handed to it (protocol 2.16.0), for `read_canvas`, for the location's reason. */
  address: SharedAddress | null = null,
  /* What each container declared for its footer (protocol 2.38.0), for `read_canvas` and `press_item`. */
  footers: Readonly<Record<string, readonly FooterItem[]>> = {},
): Promise<void> {
  return fetch('/host/headers', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    /* `at`, so a posting that arrives after a later one does not replace it. */
    body: JSON.stringify({ page: pageId(), kehikko, at: Date.now(), headers, location, address, footers }),
  })
    .then(() => undefined)
    .catch(() => {
      /* See above. */
    })
}

/**
 * A module's frame on a kehikko this page has open, to look at or to give a new document
 * (`reload_container`). `id` comes back with the answer, through `answerPress`.
 */
export interface FrameOrder {
  id: string
  kehikko: number
  module: string
  /** `spare`: the host asks for itself, whether the page may be loaded again for an update (`shared/pageSpare.ts`). */
  do: 'look' | 'reload' | 'spare'
  by: string
  reason: string
}

/** A frame order off the stream, or `null` for anything that is not one — and for one addressed to another page. */
export function frameOrderIn(value: unknown, page: string = pageId()): FrameOrder | null {
  if (typeof value !== 'object' || value === null) return null
  const said = value as Record<string, unknown>
  const short = (one: unknown, most = 64): one is string => typeof one === 'string' && one.length > 0 && one.length <= most
  if (said.page !== page) return null
  if (!short(said.id) || !short(said.module) || !short(said.by, 200) || !short(said.reason, REASON_MOST)) return null
  if (typeof said.kehikko !== 'number' || !Number.isInteger(said.kehikko) || said.kehikko <= 0) return null
  if (said.do !== 'look' && said.do !== 'reload' && said.do !== 'spare') return null
  return { id: said.id, kehikko: said.kehikko, module: said.module, do: said.do, by: said.by, reason: said.reason }
}

/** Tell the server what became of a press it ordered: taken, or not and why; of a frame, what this page knows of it and what came of its reload. */
export function answerPress(
  id: string,
  came: { ok: boolean; why: string; told?: readonly Told[]; ignored?: boolean; frame?: FrameFacts; reloaded?: { ms: number | null }; says?: PageSays },
): Promise<void> {
  return fetch('/host/pressed', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ page: pageId(), id, ok: came.ok, why: came.why, ...(came.told ? { told: came.told } : {}), ...(came.ignored ? { ignored: true } : {}), ...(came.frame ? { frame: came.frame } : {}), ...(came.reloaded ? { reloaded: came.reloaded } : {}), ...(came.says ? { says: came.says } : {}) }),
  })
    .then(() => undefined)
    .catch(() => {
      /* The server gives up on its own deadline and says no page answered. */
    })
}
