import { footerItemsSchema, headerItemsSchema, sharedAddressSchema, sharedLocationSchema, type FooterItem, type HeaderItem, type SharedAddress, type SharedLocation } from 'kehikot-module-protocol'

import type { Pressed, Pressing } from '../../src/shared/header.ts'
import { frameFactsIn, type FrameFacts } from '../../src/shared/frameReload.ts'
import { toldIn, type Told } from '../../src/shared/jump.ts'
import { PAGE_SAYS, type PageSays } from '../../src/shared/pageSpare.ts'
import { ARRIVAL_WAIT_MS } from '../../src/shared/navigate.ts'
import type { AddressOrder, FrameOrder, JumpOrder, PressOrder } from './wake.ts'
import { at, type RouteTable } from '../base/routes.ts'
import { HELD_WHY } from './heldOrders.ts'
import { pageSaysOf } from './pageSpare.ts'

/**
 * How long a `jump` waits for the page: a switch of project may take
 * `ARRIVAL_WAIT_MS` to arrive, and a step is walked after that.
 */
export const JUMP_ANSWER_MS = ARRIVAL_WAIT_MS + 8000

/**
 * How long a frame order waits for the page: a reload waits there for the new document to answer
 * (`PAGE_ANSWERS_MS` in `src/app/useAgentReloads.ts`, ten seconds), and this outlasts it.
 */
export const FRAME_ANSWER_MS = 14_000

/** What a frame order nobody answered comes to: whether it was carried out is not known. */
export const FRAME_LATE = 'The window showing this kehikko did not answer in time.'

/**
 * A page's answer to an order: a press's; for a jump, who was told of a step (`jump`); and about a
 * frame, what the page knows of it and, for a reload, how long its new document took to answer
 * (null: it has not).
 */
/** `held`: the page rests while hidden, and gets the order when it is back (`heldOrders.ts`); `why` says so. */
export type Came = Pressed & { told?: Told[]; ignored?: boolean; frame?: FrameFacts; reloaded?: { ms: number | null }; says?: PageSays; held?: boolean }

/**
 * What the modules on an open kehikko have declared for their headers, as
 * the pages told the server — and the one way an agent's press reaches a
 * module's frame.
 *
 * ## Why the server has to be told
 *
 * A module declares its header (`kehikot.header`) to the document that
 * framed it, which is a page in a browser. The host's MCP door is here, on
 * the server, and has never heard any of it. So the page says it again:
 * `POST /host/headers`, the whole map for the kehikko it has open, every time
 * it changes. `read_canvas` lists a container's items from that, and
 * `press_item` judges a press against it before anything is sent anywhere.
 *
 * The same posting carries where in a change's code somebody is pointing on
 * that kehikko (`location`, protocol 2.13.0; see `src/shared/location.ts`), so
 * `read_canvas` can say it. The same kind of fact, the same trust: a page's
 * word, parsed with the protocol's schema, dropped when it does not parse.
 *
 * Held in memory, per page, and never written down. It is a fact about a
 * screen — which is why `kehikot.json` and the canvases database know
 * nothing of it — and it is gone when the process is; a page says it again
 * when its stream reopens.
 *
 * ## What a posting is trusted for, which is not much
 *
 * It is a browser's word about what a frame said. So:
 *
 *  - Both routes answer only a request this host's own page sent — JSON, with
 *    an `Origin` that is one of the page's (`PAGE_ONLY` in `guard.ts`, the
 *    check "Restart anyway" has, made there before a route is chosen and not
 *    again here). A module's frame is another origin, and so is any
 *    other site: neither can declare a header for somebody else, or answer a
 *    press it was not asked to make.
 *  - Every list is parsed with the protocol's own schema, which bounds every
 *    string and refuses `agents: true` beside `tool` or on a confirmed run.
 *    A list that does not parse is dropped whole, as the page's own
 *    conversation drops one.
 *  - A posting counts only while a stream of that page is open. A press
 *    travels down that stream, so a page that cannot be reached is not one
 *    whose word about its modules is worth anything.
 *  - And the page judges the press again, against what the frame declared to
 *    IT (`orderedRef` in `App.tsx`). What is held here decides what an agent
 *    is TOLD and what is refused early; it is never the last word on whether
 *    a module's item is pressed.
 *
 * ## The press
 *
 * `press` picks the page, hands it a `PressOrder` down its own stream
 * (`Wakes.press`), and waits for that page to post what the module said to
 * `/host/pressed`. No answer by the deadline is "not pressed", and says so.
 * The id is random and is the only thing that pairs an answer with a press:
 * an answer naming an id nobody is waiting on, or from another page than the
 * one that was asked, settles nothing.
 */

/** How many pages' postings are kept. The bound `open.ts` puts on pages. */
const PAGES_MAX = 64
/** How many modules one posting may name: `PLACEMENTS_MAX` in `canvases.ts`. */
const MODULES_MAX = 64
/** A posting is read as text first, and one longer than this is not read at all. */
const BODY_MAX = 1024 * 1024

/**
 * How long a `press_item` waits for the page's answer.
 *
 * Longer than the page waits for the module (`PRESSED_TIMEOUT_MS`, three
 * seconds), which is longer than the module's own client waits for its
 * listener (`PRESS_BACKSTOP_MS`, two): each side that is waiting on another
 * outlasts it, so the sentence an agent reads is the innermost one that
 * applies — the module's reason if it gave one, "did not answer" if it did
 * not, and "no page answered" only when the page itself is gone.
 */
export const PRESS_ANSWER_MS = 6000

interface Posting {
  kehikko: number
  /** When it was posted, by the page's own clock: an older one that arrives late does not replace a newer. */
  at: number
  headers: Map<string, HeaderItem[]>
  /** Protocol 2.38.0: what each container declared for its footer. */
  footers: Map<string, FooterItem[]>
  /** Where in a change's code somebody is pointing on this kehikko, or null. */
  location: SharedLocation | null
  /** The last web address handed to this kehikko (protocol 2.16.0), or null. */
  address: SharedAddress | null
}

interface Waiting {
  page: string
  resolve(came: Came): void
  timer: ReturnType<typeof setTimeout>
}

/** What a kehikko's containers have declared, and the page that said so. */
export interface Declared {
  page: string
  headers: ReadonlyMap<string, readonly HeaderItem[]>
  footers: ReadonlyMap<string, readonly FooterItem[]>
  location: SharedLocation | null
  address: SharedAddress | null
}

/** One page's lists as last parsed, by `h:<module>` / `f:<module>`, beside the text each was parsed from. */
type Parsed = Map<string, { text: string; items: unknown[] | null }>

/**
 * `items` parsed with `schema` — or, when its text is what the page posted for `key` last time, what was parsed then
 * (null: it did not parse). Kept in `now` either way, so a module the page no longer posts is dropped (#611).
 */
function parsedOnce<T>(before: Parsed | undefined, now: Parsed, key: string, items: unknown, schema: { safeParse(raw: unknown): { success: true; data: T[] } | { success: false } }): T[] | null {
  const text = JSON.stringify(items) ?? ''
  const had = before?.get(key)
  const out = had && had.text === text ? (had.items as T[] | null) : (() => {
    const parsed = schema.safeParse(items)
    return parsed.success ? parsed.data : null
  })()
  now.set(key, { text, items: out })
  return out
}

export class Headers {
  #pages = new Map<string, Posting>()
  #waiting = new Map<string, Waiting>()
  /**
   * Each page's lists as last parsed (#611). A page posts its whole kehikko every time one module's header moves, so
   * most lists are what they were: compared as text, they are not parsed again. In memory, one per page kept.
   */
  #parsed = new Map<string, Parsed>()

  /**
   * One page saying what the modules on its open kehikko have declared.
   *
   * The whole map, replacing what that page said before. Answers `null`, or
   * the sentence saying what was wrong with it.
   */
  posted(page: string, kehikko: number, at: number, raw: unknown, rawLocation: unknown = null, rawAddress: unknown = null, rawFooters: unknown = null): string | null {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return 'headers is an object of module id to its items.'
    const entries = Object.entries(raw as Record<string, unknown>)
    if (entries.length > MODULES_MAX) return `No kehikko holds more than ${MODULES_MAX} containers.`
    const before = this.#parsed.get(page)
    const now: Parsed = new Map()
    const headers = new Map<string, HeaderItem[]>()
    for (const [id, items] of entries) {
      if (!id || id.length > 64) continue
      /* A list that does not parse is a module the page should not have
         forwarded; dropped, and the rest of the posting stands. */
      const parsed = parsedOnce(before, now, `h:${id}`, items, headerItemsSchema)
      if (parsed) headers.set(id, parsed)
    }
    /* Footers (protocol 2.38.0), held as the headers are: a list that does not parse is dropped, and an
       older page that posts none has declared none. */
    const footers = new Map<string, FooterItem[]>()
    if (typeof rawFooters === 'object' && rawFooters !== null && !Array.isArray(rawFooters)) {
      for (const [id, items] of Object.entries(rawFooters as Record<string, unknown>).slice(0, MODULES_MAX)) {
        if (!id || id.length > 64) continue
        const parsed = parsedOnce(before, now, `f:${id}`, items, footerItemsSchema)
        if (parsed) footers.set(id, parsed)
      }
    }
    /* A location that does not parse is none: the headers still stand. */
    const read = rawLocation === null || rawLocation === undefined ? null : sharedLocationSchema.safeParse(rawLocation)
    const location = read?.success ? read.data : null
    /* An address that does not parse is none, for the location's reason. */
    const given = rawAddress === null || rawAddress === undefined ? null : sharedAddressSchema.safeParse(rawAddress)
    const address = given?.success ? given.data : null
    const held = this.#pages.get(page)
    if (held && held.at > at) return null
    if (!held && this.#pages.size >= PAGES_MAX) {
      const oldest = [...this.#pages.entries()].sort((a, b) => a[1].at - b[1].at)[0]
      if (oldest) this.forget(oldest[0])
    }
    this.#pages.set(page, { kehikko, at, headers, footers, location, address })
    this.#parsed.set(page, now)
    return null
  }

  /** A page that has said it has nothing open any more. */
  forget(page: string): void {
    this.#pages.delete(page)
    this.#parsed.delete(page)
  }

  /**
   * What the containers on one kehikko have declared, from the page that can
   * be asked to press them — or `null` when no page that is listening has
   * that kehikko open.
   *
   * `hears` is whether a stream of a page is open (`Wakes.hears`). Two
   * windows on one kehikko are two postings of the same frames' words; the
   * later one is taken, and the press goes to that page alone.
   */
  on(kehikko: number, hears: (page: string) => boolean): Declared | null {
    let found: { page: string; posting: Posting } | null = null
    for (const [page, posting] of this.#pages) {
      if (posting.kehikko !== kehikko || !hears(page)) continue
      if (!found || posting.at > found.posting.at) found = { page, posting }
    }
    return found
      ? { page: found.page, headers: found.posting.headers, footers: found.posting.footers, location: found.posting.location, address: found.posting.address }
      : null
  }

  /** Every page that is listening, with the kehikko it has open. */
  pages(hears: (page: string) => boolean): { page: string; kehikko: number }[] {
    return [...this.#pages].flatMap(([page, { kehikko }]) => (hears(page) ? [{ page, kehikko }] : []))
  }

  /** How many pages that are listening have said they have this kehikko open. */
  windows(kehikko: number, hears: (page: string) => boolean): number {
    let count = 0
    for (const [page, posting] of this.#pages) if (posting.kehikko === kehikko && hears(page)) count += 1
    return count
  }

  /**
   * Ask one page to press, and wait for what it says came of it.
   *
   * `send` writes the order to that page's streams and answers whether there
   * was one to write to. `null` when there was not: the page went away
   * between being chosen and being asked.
   */
  press(
    page: string,
    order: Omit<PressOrder, 'id' | 'page'>,
    send: (order: PressOrder) => boolean | 'held',
    waitMs = PRESS_ANSWER_MS,
  ): Promise<Came | null> {
    return this.#ask(
      page,
      (id) => send({ ...order, id, page }),
      'The page that has this kehikko open did not say what came of the press in time, so it is not known '
        + 'whether it was pressed. read_canvas shows how the item stands now.',
      waitMs,
    )
  }

  /**
   * Ask one page to show an address an agent asked for (protocol 2.16.0), and
   * wait for what it says came of it: the same road and the same answer as a
   * press. `null` when the page went away before it could be asked.
   */
  openAddress(
    page: string,
    order: Omit<AddressOrder, 'id' | 'page'>,
    send: (order: AddressOrder) => boolean | 'held',
    waitMs = PRESS_ANSWER_MS,
  ): Promise<Came | null> {
    return this.#ask(
      page,
      (id) => send({ ...order, id, page }),
      'The page that has this kehikko open did not say in time whether it showed the address. read_canvas says the last address it holds.',
      waitMs,
    )
  }

  /**
   * Ask one page to jump the view where an agent asked, and wait for what
   * came of it: the same road and the same answer as a press, with who was
   * told of a step. `null` when the page went away before it could be asked.
   */
  jump(
    page: string,
    order: Omit<JumpOrder, 'id' | 'page'>,
    send: (order: JumpOrder) => boolean | 'held',
    waitMs = JUMP_ANSWER_MS,
  ): Promise<Came | null> {
    return this.#ask(
      page,
      (id) => send({ ...order, id, page }),
      'The page on screen did not say in time what came of the jump, so it is not known where it ended. read_canvas and my_place say where the person is.',
      waitMs,
    )
  }

  /**
   * Ask one page what it knows of a module's frame, or to reload it, and wait for what came of it:
   * the same road and the same answer as a press. `null` when the page went away before it could be
   * asked.
   */
  frame(
    page: string,
    order: Omit<FrameOrder, 'id' | 'page'>,
    send: (order: FrameOrder) => boolean | 'held',
    waitMs = FRAME_ANSWER_MS,
  ): Promise<Came | null> {
    return this.#ask(page, (id) => send({ ...order, id, page }), FRAME_LATE, waitMs)
  }

  #ask(page: string, send: (id: string) => boolean | 'held', late: string, waitMs: number): Promise<Came | null> {
    const id = crypto.randomUUID()
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id)
        resolve({ ok: false, why: late })
      }, waitMs)
      this.#waiting.set(id, { page, resolve, timer })
      const sent = send(id)
      if (sent === true) return
      clearTimeout(timer)
      this.#waiting.delete(id)
      resolve(sent === 'held' ? { ok: false, held: true, why: HELD_WHY } : null)
    })
  }

  /** A page's answer to an order. `false` when nobody was waiting on that id from that page. */
  answered(page: string, id: string, came: Came): boolean {
    const waiting = this.#waiting.get(id)
    if (!waiting || waiting.page !== page) return false
    clearTimeout(waiting.timer)
    this.#waiting.delete(id)
    waiting.resolve(came)
    return true
  }

  /** How many presses are out. For tests. */
  get waiting(): number {
    return this.#waiting.size
  }
}

export interface HeadersDeps {
  /** Whether a stream of this page is open, and a way to write an order to it. See `Wakes`. */
  hears(page: string): boolean
  send(order: PressOrder): boolean | 'held'
  /** Write an address order to that page's streams (protocol 2.16.0). Absent: no agent may hand over an address. */
  sendAddress?(order: AddressOrder): boolean | 'held'
  /** Write a jump to that page's streams. Absent: no agent may jump the view. */
  sendJump?(order: JumpOrder): boolean | 'held'
  /** Write a frame order to that page's streams. Absent: no agent may reload a page. */
  sendFrame?(order: FrameOrder): boolean | 'held'
  /** Override `PRESS_ANSWER_MS`, for a test. */
  waitMs?: number
}

/**
 * The two routes the page reaches, and the two things the MCP door is given.
 *
 * `POST /host/headers` `{ page, kehikko, at?, headers, location?, address? }` and
 * `POST /host/pressed` `{ page, id, ok, why }`. Anything that is not this
 * host's own page was refused before it got here (`guard.ts`).
 */
/** An answer about a frame (`Came`). What does not parse is none. */
function aboutFrame(body: Record<string, unknown>): Pick<Came, 'frame' | 'reloaded' | 'says'> {
  const frame = frameFactsIn(body.frame)
  const ms = typeof body.reloaded === 'object' && body.reloaded !== null ? (body.reloaded as { ms?: unknown }).ms : undefined
  const reloaded = ms === null || (typeof ms === 'number' && Number.isFinite(ms) && ms >= 0) ? { ms } : null
  const says = PAGE_SAYS.find((one) => one === body.says)
  return { ...(frame && { frame }), ...(reloaded && { reloaded }), ...(says && { says }) }
}
/** What this desk answers (`routes.ts`): what the page says, both the page's alone. */
export const HEADER_ROUTES = {
  headers: { method: 'POST', path: '/host/headers', pageOnly: true },
  pressed: { method: 'POST', path: '/host/pressed', pageOnly: true },
} as const satisfies RouteTable

export function headersDesk(deps: HeadersDeps, held = new Headers()) {
  const short = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 64

  async function route(request: Request, url: URL): Promise<Response | null> {
    const which = at(HEADER_ROUTES.headers, request, url) ? 'headers' : at(HEADER_ROUTES.pressed, request, url) ? 'pressed' : null
    if (which === null) return null
    const text = await request.text().catch(() => '')
    if (text.length > BODY_MAX) return reply({ ok: false, why: 'That is more than any kehikko’s headers come to.' }, 413)
    let body: Record<string, unknown> | null = null
    try {
      const parsed: unknown = JSON.parse(text)
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) body = parsed as Record<string, unknown>
    } catch {
      /* Not JSON: refused below. */
    }
    if (!body || !short(body.page)) return reply({ ok: false, why: 'A posting names the page making it.' }, 400)

    if (which === 'headers') {
      const kehikko = body.kehikko
      if (typeof kehikko !== 'number' || !Number.isInteger(kehikko) || kehikko <= 0) {
        return reply({ ok: false, why: 'A posting of headers names the kehikko the page has open.' }, 400)
      }
      const at = typeof body.at === 'number' && Number.isFinite(body.at) ? body.at : Date.now()
      const wrong = held.posted(body.page, kehikko, at, body.headers, body.location, body.address, body.footers)
      return wrong ? reply({ ok: false, why: wrong }, 400) : reply({ ok: true })
    }

    if (!short(body.id) || typeof body.ok !== 'boolean') {
      return reply({ ok: false, why: 'An answer to a press names the press, and says whether it was taken.' }, 400)
    }
    const why = typeof body.why === 'string' ? body.why.slice(0, 600) : ''
    /* Who a turn to a step told, when the answer is to one; anything that does not parse is none. */
    const told = body.told === undefined ? null : toldIn(body.told)
    return reply({
      ok: held.answered(body.page, body.id, {
        ok: body.ok,
        why,
        ...(told ? { told } : {}),
        ...(body.ignored === true ? { ignored: true } : {}),
        ...aboutFrame(body),
      }),
    })
  }

  return {
    route,
    held,
    pageSays: (module: string) => pageSaysOf(held, deps, module),
    /** What `mcp.ts` is handed: see `Door.headers` there. */
    door: {
      on: (kehikko: number): ReadonlyMap<string, readonly HeaderItem[]> | null =>
        held.on(kehikko, deps.hears)?.headers ?? null,
      /* What each container declared for its footer (protocol 2.38.0); `null` as `on`. */
      footers: (kehikko: number): ReadonlyMap<string, readonly FooterItem[]> | null =>
        held.on(kehikko, deps.hears)?.footers ?? null,
      /* `undefined` when no listening page has the kehikko open: nobody can say. */
      location: (kehikko: number): SharedLocation | null | undefined => {
        const found = held.on(kehikko, deps.hears)
        return found ? found.location : undefined
      },
      /* The last address on a kehikko, for `read_canvas`; `undefined` when nobody can say. */
      address: (kehikko: number): SharedAddress | null | undefined => {
        const found = held.on(kehikko, deps.hears)
        return found ? found.address : undefined
      },
      /* An agent's `open_address`, handed to the page that has the kehikko open. `null`: no such page. */
      openAddress: (kehikko: number, url: string, title?: string): Promise<Came | null> => {
        const found = held.on(kehikko, deps.hears)
        const send = deps.sendAddress
        if (!found || !send) return Promise.resolve(null)
        return held.openAddress(found.page, { kehikko, url, ...(title === undefined ? {} : { title }) }, send, deps.waitMs)
      },
      /* An agent's `jump`, handed to the page that has this kehikko (the one on screen) open. `null`: no such page. */
      jump: (kehikko: number, ask: Omit<JumpOrder, 'id' | 'page'>): Promise<Came | null> => {
        const found = held.on(kehikko, deps.hears)
        const send = deps.sendJump
        if (!found || !send) return Promise.resolve(null)
        return held.jump(found.page, ask, send, deps.waitMs)
      },
      /* An agent's `reload_container`, handed to the page that has the kehikko open. `null`: no such page. */
      frame: (kehikko: number, ask: Omit<FrameOrder, 'id' | 'page' | 'kehikko'>): Promise<Came | null> => {
        const found = held.on(kehikko, deps.hears)
        const send = deps.sendFrame
        if (!found || !send) return Promise.resolve(null)
        return held.frame(found.page, { ...ask, kehikko }, send, deps.waitMs)
      },
      /* How many listening windows have a kehikko open. */
      windows: (kehikko: number): number => held.windows(kehikko, deps.hears),
      press: (kehikko: number, module: string, press: Pressing): Promise<Came | null> => {
        const found = held.on(kehikko, deps.hears)
        if (!found) return Promise.resolve(null)
        return held.press(
          found.page,
          { kehikko, module, item: press.item, ...(press.value === undefined ? {} : { value: press.value }), ...(press.place === 'footer' ? { place: 'footer' as const } : {}), ...(press.place === 'footer' && press.text !== undefined ? { text: press.text } : {}) },
          deps.send,
          deps.waitMs,
        )
      },
    },
  }
}

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}
