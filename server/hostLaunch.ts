import { frameCode, LAUNCH_SECRET_ENV, launchHeaders, mintLaunchSecret, SESSION_REFUSAL } from 'kehikot-module-protocol/serve'

import { refusal, type Launch, type Own, type Refusal } from './guard.ts'
import {
  LAUNCH_REQUIRE_ENV,
  launchAddress,
  launchLanding,
  launchSecretFor,
  launchingFetch,
  loopbackOrigin,
  NONCE_REFUSED,
  PageNonces,
  relayed,
  SESSION_PATH,
  setLaunchSecret,
  type LaunchRule,
} from './base/launchSecret.ts'
import { launchSecretFile } from './base/machineDirs.ts'
import { json } from './base/routes.ts'

/** This host's launch, as `server.ts` wires it: the secret, and the one gate every request passes. */
export interface HostLaunch {
  readonly secret: string
  /** What this start holds callers to (`launchRule`): off, the launch is carried and not asked. */
  readonly rule: LaunchRule
  /** What every door a session is handed carries (`Authorization: Bearer …`, protocol 2.148.0). */
  doorHeaders(): Record<string, string>
  /** A fresh code for a module's frame (`POST /host/frame-code`, protocol 2.151.0). */
  frameCode(moduleId: string): string
  /**
   * A development host's page is opened by a person, not the desktop shell: the address that gives it
   * its session, on the terminal alone (never `console`, which `hostLog.ts` copies to host.log), the
   * way Jupyter prints its token.
   */
  announce(hostOrigin: string): void
  /**
   * The module proxy's `fetch` (`moduleProxy.ts`): what it relays is sent what the caller carried,
   * never this host's launch secret (`relayed`), so a frame's request is held to the module's own doors.
   */
  readonly relayingFetch: typeof fetch
  /** Where a module answers (every registered module's, every running version's): the calls that carry the secret. */
  carryTo(origins: () => Iterable<string>): void
  /** Before anything is routed: the guard's refusal, the page's landing or its nonce; null to route it. */
  gate(request: Request, url: URL): Response | null
}

/**
 * The launch secret (protocol 2.148.0, `launchSecret.ts`): this port's, kept 0600 in `launch/<port>`
 * and reused across restarts (minted when missing or untrustworthy; deleting the file rotates it),
 * there before this host listens, handed to the modules it starts, and asked of every program and page
 * by the guard (`guard.ts`, rules 6–9). One inherited from whoever started this process is another
 * host's, and is dropped so nothing this host runs passes it on. `page` is the page's origin for the
 * landing ('' when this host serves the page itself). `port` is the public port — the one the desktop
 * shell holds in front of this host (`front.ts`) — never the one this host listens on behind it: callers
 * find the file by the address they call.
 *
 * `rule` (`launchRule`) says what is asked: a refusal it does not hold is logged once and the request
 * routed as before, and modules are handed the secret only once programs are held to it.
 */
export async function openLaunch(port: number, own: Own, page: (url: URL) => string, rule: LaunchRule): Promise<HostLaunch> {
  delete process.env[LAUNCH_SECRET_ENV]
  const secret = await launchSecretFor(launchSecretFile(port), mintLaunchSecret)
  setLaunchSecret(secret, rule.programs)
  const wouldRefuse = new WouldRefuse()
  const nonces = new PageNonces()
  const launch: Launch = { secret, nonces }
  /* Set once the registry and the versions are known; this host's own door from the start. */
  let moduleOrigins: () => Iterable<string> = () => []
  /* Every call this host makes to a module or to its own door carries the secret; a relayed one never does. */
  globalThis.fetch = launchingFetch(globalThis.fetch, secret, (origin) => {
    if (origin === `http://127.0.0.1:${port}`) return true
    for (const address of moduleOrigins()) if (loopbackOrigin(address) === origin) return true
    return false
  })
  return {
    secret,
    rule,
    doorHeaders: () => launchHeaders(secret),
    frameCode: (moduleId) => frameCode(secret, moduleId),
    announce: (hostOrigin) => void process.stdout.write(`open the canvas at ${launchAddress(hostOrigin, secret)}\n`),
    relayingFetch: Object.assign((input: string | URL | Request, init?: RequestInit) => relayed(() => fetch(input, init)), fetch),
    carryTo: (origins) => void (moduleOrigins = origins),
    /* One check for every route, so none can be added without it (`guard.ts`). */
    gate(request, url) {
      const refused = refusal({ method: request.method, pathname: url.pathname, headers: request.headers }, own, launch)
      if (refused && held(refused, rule)) {
        /* `reason` for a module's server: the protocol's `askHost` reads a refusal of that shape, and passes its words on
           rather than taking the host for one that did not answer. */
        const said = json({ ok: false, error: refused.why, why: refused.why, ...(refused.status === 401 ? { reason: 'failed' } : {}), ...(refused.refused ? { refused: refused.refused } : {}) }, refused.status)
        if (refused.status === 401) said.headers.set('www-authenticate', 'Bearer realm="kehikot"')
        return said
      }
      if (refused) wouldRefuse.note(request.method, url.pathname, refused)
      /* The page opened with the launch code: its session cookie, and on to the page without the code. */
      const landing = launchLanding(url, request.method, secret, page(url))
      if (landing) return landing
      /* The page's nonce for its writes, minted for a page holding the session cookie (the guard asked it). */
      if (url.pathname === SESSION_PATH && request.method === 'POST') return json({ ok: true, nonce: nonces.mint() })
      return null
    },
  }
}

/** Whether `rule` holds a request to this refusal: the page's (no session, a nonce to renew) under `page`, every other under `programs`. */
export function held(refused: Refusal, rule: LaunchRule): boolean {
  if (refused.status !== 401) return true
  const pages = refused.why === SESSION_REFUSAL || refused.refused === NONCE_REFUSED
  return pages ? rule.page : rule.programs
}

/** How many different refusals not held are logged in one start: enough to see every kind of caller, never a flood. */
const WOULD_REFUSE_MOST = 200

/**
 * What the launch would refuse, while it is not required: one line in host.log per method, route and
 * reason, so the person (or the agent turning the switch on) can see who still calls without the key.
 * Never a header's value: the line says what was missing, not what was carried.
 */
export class WouldRefuse {
  private readonly told = new Set<string>()
  note(method: string, pathname: string, refused: Refusal): void {
    const route = pathname.split('/').slice(0, 4).join('/') || '/'
    const key = `${method} ${route} ${refused.refused ?? refused.status}`
    if (this.told.has(key) || this.told.size >= WOULD_REFUSE_MOST) return
    this.told.add(key)
    const missing = refused.refused === NONCE_REFUSED ? 'page nonce' : refused.why === SESSION_REFUSAL ? 'page session' : 'launch key'
    console.log(`launch: would refuse ${key.split(' ').slice(0, 2).join(' ')} — it carried no ${missing}; answered, because ${LAUNCH_REQUIRE_ENV} is off`)
  }
}
