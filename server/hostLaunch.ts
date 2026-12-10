import { frameCode, LAUNCH_SECRET_ENV, launchHeaders, mintLaunchSecret } from 'kehikot-module-protocol/serve'

import { refusal, type Launch, type Own } from './guard.ts'
import { launchAddress, launchLanding, launchSecretFor, launchingFetch, loopbackOrigin, PageNonces, relayed, SESSION_PATH, setLaunchSecret } from './base/launchSecret.ts'
import { launchSecretFile } from './base/machineDirs.ts'
import { json } from './base/routes.ts'

/** This host's launch, as `server.ts` wires it: the secret, and the one gate every request passes. */
export interface HostLaunch {
  readonly secret: string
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
 * landing ('' when this host serves the page itself).
 */
export async function openLaunch(port: number, own: Own, page: (url: URL) => string): Promise<HostLaunch> {
  delete process.env[LAUNCH_SECRET_ENV]
  const secret = await launchSecretFor(launchSecretFile(port), mintLaunchSecret)
  setLaunchSecret(secret)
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
    doorHeaders: () => launchHeaders(secret),
    frameCode: (moduleId) => frameCode(secret, moduleId),
    announce: (hostOrigin) => void process.stdout.write(`open the canvas at ${launchAddress(hostOrigin, secret)}\n`),
    relayingFetch: Object.assign((input: string | URL | Request, init?: RequestInit) => relayed(() => fetch(input, init)), fetch),
    carryTo: (origins) => void (moduleOrigins = origins),
    /* One check for every route, so none can be added without it (`guard.ts`). */
    gate(request, url) {
      const refused = refusal({ method: request.method, pathname: url.pathname, headers: request.headers }, own, launch)
      if (refused) {
        const said = json({ ok: false, error: refused.why, why: refused.why, ...(refused.refused ? { refused: refused.refused } : {}) }, refused.status)
        if (refused.status === 401) said.headers.set('www-authenticate', 'Bearer realm="kehikot"')
        return said
      }
      /* The page opened with the launch code: its session cookie, and on to the page without the code. */
      const landing = launchLanding(url, request.method, secret, page(url))
      if (landing) return landing
      /* The page's nonce for its writes, minted for a page holding the session cookie (the guard asked it). */
      if (url.pathname === SESSION_PATH && request.method === 'POST') return json({ ok: true, nonce: nonces.mint() })
      return null
    },
  }
}
