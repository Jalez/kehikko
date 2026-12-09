import { SERVICE_CALL_SAYS, asksPerson, callDeclined, callUnavailable, readServiceCall, type ServicesCallResult } from 'kehikot-module-protocol'

import { START_SAYS, type StartOffer } from '../shared/serviceCalls.ts'
import type { StandingAt } from './adoptClient.ts'
import type { CallFrom } from './serviceCallsClient.ts'

/**
 * A module's page calls another module's service (`services.call`, protocol 2.116.0): the page's rules,
 * kept apart from React. What a call may say is the protocol's reader; the server reads it again.
 *
 *  - **A fresh press** in the module's frame, read when the request arrived (`gesture.ts`). The press that
 *    closed this host's own dialog activates the whole document, so for a moment after it only a press
 *    this page saw into the module's frame counts: a module cannot ask again off the back of a Cancel.
 *  - **The host's dialog, every time**: the call is answered `asked` once it is open, and what the person
 *    chooses there is never sent. There is no "do not ask again". One exception (protocol 2.126.0, `asksPerson`):
 *    closing a draft stops the conversation that was only reading for it, on the press alone (`direct`).
 *  - **One at a time**, whichever module asks.
 *  - **Three dismissals in ten minutes** mute the module here until the page is loaded again: kept in this
 *    page, so a load is the way back, and the module is told so in words.
 */

/** How long a press on the host's own dialog stays the document's activation, in every engine here. */
export const ACTIVATION_MS = 6000
export const DISMISSALS = 3
export const DISMISSALS_MS = 10 * 60_000

export const SERVICE_CALL_PAGE_SAYS = {
  busy: 'Nothing was done: you are being asked about another one.',
  muted: 'Nothing was done: you closed three of its requests within ten minutes, so it may not ask again until Kehikot’s page is loaded again.',
  notHere: 'Nothing was done: this module’s container is not showing its page on the kehikko that is open.',
  noProject: 'Nothing was done: no project is open.',
  pinned: 'Nothing was done: this container is pinned to another project. Unpin it, or open that project.',
  noManifest: 'This host has not read this module’s manifest, so it relays nothing for it.',
} as const

/** Where the frame that asks stands, or why it cannot ask from there. */
export type AskedFrom = { project: number; kehikko: string | null; from: StandingAt; busy: boolean } | { why: string }

/** The dialog, while it is open: what it shows, and what Start sends. */
export interface Asking {
  /** One per call: a new dialog is a new one. */
  key: number
  call: CallFrom
  from: StandingAt
  offer: StartOffer
}

export interface ServiceCallDoorDeps {
  here(module: string): AskedFrom
  /** `from`: where the person stands, which is where a start that names no space works (protocol 2.138.0). */
  offer(call: CallFrom, from: StandingAt): Promise<{ offer: StartOffer } | { result: ServicesCallResult }>
  /** Open the dialog, or close it (null). */
  show(asking: Asking | null): void
  /** Whether this page saw a press into the module's frame just now. */
  sawPress(module: string): boolean
  /** Refused for want of a press: the next one into the frame should be one this page sees. */
  letGo(module: string): void
  /**
   * A call the person is NOT asked about in the dialog (protocol 2.126.0, `asksPerson`: a stop `forDraft` — the person
   * closed the draft): sent on the fresh press alone, and answered with what came of it. Absent: such a call is put to the
   * dialog like every other.
   */
  direct?(call: CallFrom, from: StandingAt): Promise<ServicesCallResult>
  clock?: () => number
}

export class ServiceCallDoor {
  #waiting = false
  #closed = -Infinity
  #key = 0
  readonly #dismissed = new Map<string, number[]>()
  readonly #muted = new Set<string>()

  constructor(private readonly deps: ServiceCallDoorDeps) {}

  #now(): number {
    return (this.deps.clock ?? Date.now)()
  }

  /** One call from a module's page, answered. */
  async call(module: string, params: unknown, pressed: boolean): Promise<ServicesCallResult> {
    const fresh = pressed && (this.#now() - this.#closed > ACTIVATION_MS || this.deps.sawPress(module))
    const read = readServiceCall(params, { kind: 'page', pressed: fresh })
    if (!read.ok) {
      if (read.result.why === SERVICE_CALL_SAYS.noPress) this.deps.letGo(module)
      return read.result
    }
    if (this.#muted.has(module)) return callDeclined(SERVICE_CALL_PAGE_SAYS.muted)
    if (this.#waiting) return callDeclined(SERVICE_CALL_PAGE_SAYS.busy)
    const here = this.deps.here(module)
    if ('why' in here) return callDeclined(here.why)
    if (here.busy) return callDeclined(SERVICE_CALL_PAGE_SAYS.busy)
    if (this.deps.direct && !asksPerson(read)) return this.deps.direct({ module, project: here.project, kehikko: here.kehikko, params }, here.from)
    /* Taken before anything is awaited: a second call in the same moment finds it taken. */
    this.#waiting = true
    const call: CallFrom = { module, project: here.project, kehikko: here.kehikko, params }
    const got = await this.deps.offer(call, here.from).catch(() => ({ result: callUnavailable('Kehikot could not be asked. Nothing was started.') }))
    if ('result' in got) {
      this.#waiting = false
      return got.result
    }
    this.#key += 1
    this.deps.show({ key: this.#key, call, from: here.from, offer: got.offer })
    /* With nobody to do it the dialog says so, and how to add one; there is nothing to decide. */
    if (!got.offer.agent && !got.offer.choose.length && !got.offer.had) return callUnavailable(START_SAYS.noAgent)
    return { outcome: 'asked', why: '', answer: null }
  }

  /** The dialog was closed. `dismissed`: the person was asked and started nothing. */
  closed(module: string, dismissed: boolean): void {
    const now = this.#now()
    this.#waiting = false
    this.#closed = now
    this.deps.show(null)
    if (!dismissed) return
    const lately = [...(this.#dismissed.get(module) ?? []).filter((at) => now - at < DISMISSALS_MS), now]
    this.#dismissed.set(module, lately)
    if (lately.length >= DISMISSALS) this.#muted.add(module)
  }
}
