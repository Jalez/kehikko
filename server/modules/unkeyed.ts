import { SERVER_ASK_PATH } from 'kehikot-module-protocol'
import type { Inbox } from '../inbox/inbox.ts'
import { BY } from './retired.ts'

const UNKEYED_INBOX_MODULE = 'kehikko.launch'
const UNKEYED_ITEM = 'unkeyed-modules'

/** Retire the warning left by older hosts while preserving its Inbox history. */
export function retireUnkeyedWarning(inbox: Pick<Inbox, 'openIn' | 'report'>, changed: (project: number, rev: number) => void): void {
  for (const project of inbox.openIn(UNKEYED_INBOX_MODULE, UNKEYED_ITEM)) {
    const { rev } = inbox.report(project, UNKEYED_INBOX_MODULE, BY.name, [], { origin: 'host' })
    changed(project, rev)
  }
}

/** A refused ask can name a registered module without proving who sent it. Record only a diagnostic. */
export class UnkeyedModules {
  readonly #logged = new Set<string>()

  constructor(
    private readonly known: (id: string) => string | null,
    private readonly log: (line: string) => void,
  ) {}

  async heard(gated: Response, request: Request, url: URL): Promise<Response> {
    if (gated.status !== 401 || url.pathname !== SERVER_ASK_PATH || request.method !== 'POST') return gated
    // A write with Origin follows the page session and nonce checks.
    if (request.headers.has('origin')) return gated
    const id = await askerOf(request)
    if (id === null || this.#logged.has(id)) return gated
    const name = this.known(id)
    if (name === null) return gated
    this.#logged.add(id)
    this.log(`launch: refused a call without the launch key claiming to be ${id} (${name})`)
    return gated
  }
}

/** The most of a refused ask's body read to find who it says it is: a question is small. */
const ASKER_MAX = 64 * 1024

/** The module a refused `POST /host/server-ask` says it is (`module` in its body), or null. Never throws. */
async function askerOf(request: Request): Promise<string | null> {
  try {
    const text = await request.text()
    if (text.length > ASKER_MAX) return null
    const module = (JSON.parse(text) as { module?: unknown }).module
    return typeof module === 'string' ? module : null
  } catch {
    return null
  }
}
