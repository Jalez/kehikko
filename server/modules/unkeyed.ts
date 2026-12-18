import { LIMITS, SERVER_ASK_PATH, type ActivityItem } from 'kehikot-module-protocol'

import type { Inbox } from '../inbox/inbox.ts'
import { machineHome, strays } from '../inbox/machineHome.ts'
import { BY } from './retired.ts'

/**
 * A module whose server called this host without the launch key, and was refused (docs/launch-secret.md §3).
 *
 * Since the launch is required by default, every call a module's server makes to this host carries the key
 * (`Authorization: Bearer …`), which the host hands each module it starts (`KEHIKOT_LAUNCH_SECRET`) and the
 * protocol's `askHost` sends. A module built before the key (protocol < 2.148.0), or one somebody started by
 * hand without it, is refused — never silently: its server is told `SECRET_REFUSAL`, and the person is told
 * here, by the module's registered name, what to do: update it, or let Kehikot start it.
 *
 * ONE item, about this computer, in ONE project (`machineHome`), naming every module refused so far in this
 * start. A module is named only when it is registered here (`known`), so a stranger cannot put words in the
 * Inbox; and it leaves the item the moment one of its calls carries the key (`carried`). In memory: a host that
 * starts again asks afresh.
 */

/** The host's own Inbox list for it (`HOST_LISTS`). */
export const UNKEYED_INBOX_MODULE = 'kehikko.launch'
export const UNKEYED_ITEM = 'unkeyed-modules'

const listed = (names: readonly string[]): string =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`

/** The words of the item. Pure. */
export function unkeyedWords(names: readonly string[]): { label: string; detail: string } {
  const one = names.length === 1
  return {
    label: `${listed(names)} cannot reach Kehikot: ${one ? 'it calls' : 'they call'} without the launch key. Update ${one ? 'it' : 'them'}.`,
    detail: `Kehikot answers only the programs it started, which carry its launch key. ${one ? 'This module was' : 'These modules were'} built before the key (protocol 2.148.0), or started outside Kehikot, so ${one ? 'its' : 'their'} calls are refused. Update ${one ? 'it' : 'them'} from the modules list, or start ${one ? 'it' : 'them'} from Kehikot.`,
  }
}

/** The one Inbox item. */
export function unkeyedItem(names: readonly string[]): ActivityItem {
  const words = unkeyedWords(names)
  return {
    id: UNKEYED_ITEM,
    state: 'attention',
    priority: 'normal',
    label: words.label.slice(0, LIMITS.ACTIVITY_LABEL),
    detail: words.detail.slice(0, LIMITS.ACTIVITY_DETAIL),
  } as ActivityItem
}

export interface UnkeyedDeps {
  inbox: Pick<Inbox, 'report' | 'openIn'>
  /** The projects to speak in (the open ones, else the first). */
  where(): readonly number[]
  changed(project: number, rev: number): void
  /** The registered name of a module registered here; null when it is not. */
  known(id: string): string | null
  log?(line: string): void
}

export class UnkeyedModules {
  readonly #deps: UnkeyedDeps
  readonly #names = new Map<string, string>()

  constructor(deps: UnkeyedDeps) {
    this.#deps = deps
  }

  /** The modules named now, by id. */
  get ids(): string[] {
    return [...this.#names.keys()]
  }

  /** A call that named `id` was refused for want of the key. */
  refused(id: unknown): void {
    if (typeof id !== 'string' || this.#names.has(id)) return
    const name = this.#deps.known(id)
    if (name === null) return
    this.#names.set(id, name)
    this.#deps.log?.(`launch: refused ${id} (${name}) — its server called without the launch key; the Inbox says to update it`)
    this.#put()
  }

  /**
   * The gate's refusal of `request`, answered as it is; when it is a module's server asking (`POST /host/server-ask`)
   * refused for want of the key, the module it names is named in the Inbox first.
   */
  async heard(gated: Response, request: Request, url: URL): Promise<Response> {
    if (gated.status === 401 && url.pathname === SERVER_ASK_PATH && request.method === 'POST') this.refused(await askerOf(request))
    return gated
  }

  /** A call from `id` carried the key: it leaves the item. */
  carried(id: string): void {
    if (!this.#names.delete(id)) return
    this.#put()
  }

  #put(): void {
    const held = this.#deps.inbox.openIn(UNKEYED_INBOX_MODULE, UNKEYED_ITEM)
    const names = [...this.#names.values()].sort((a, b) => a.localeCompare(b))
    const home = names.length ? machineHome(held, this.#deps.where()) : null
    for (const project of names.length ? strays(held, home) : held) this.#list(project, [])
    if (home !== null) this.#list(home, [unkeyedItem(names)])
  }

  #list(project: number, items: ActivityItem[]): void {
    const out = this.#deps.inbox.report(project, UNKEYED_INBOX_MODULE, BY.name, items, { origin: 'host' })
    this.#deps.changed(project, out.rev)
  }
}

/** The most of a refused ask's body read to find who it says it is: a question is small. */
const ASKER_MAX = 64 * 1024

/** The module a refused `POST /host/server-ask` says it is (`module` in its body), or null. Never throws. */
export async function askerOf(request: Request): Promise<string | null> {
  try {
    const text = await request.text()
    if (text.length > ASKER_MAX) return null
    const module = (JSON.parse(text) as { module?: unknown }).module
    return typeof module === 'string' ? module : null
  } catch {
    return null
  }
}
