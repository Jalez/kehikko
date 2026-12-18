import { AsyncLocalStorage } from 'node:async_hooks'
import { createHmac } from 'node:crypto'
import { chmod, mkdir, open, readFile, stat } from 'node:fs/promises'
import { dirname } from 'node:path'

import { LAUNCH_PARAM, LAUNCH_SECRET_ENV, launchCode, launchHeaders, launchSecret, sameLaunchCode, sessionCookie } from 'kehikot-module-protocol/serve'

/**
 * This host's launch secret (protocol 2.148.0, `secret.ts` in the protocol's `/serve`): what tells
 * the person's own Kehikot apart from any other process on this machine that can reach 127.0.0.1.
 *
 * ## One per port, in a file only this account reads
 *
 * `server.ts` reads it at start (`launchSecretFor`) from `launchSecretFile(port)` (`machineDirs.ts`),
 * 0600 in a 0700 folder — reused while that file is trustworthy, minted (`mintLaunchSecret`) when it is
 * missing or not; deleting the file rotates the secret — and holds it in memory. It is there before the host listens:
 * whoever started the host — the desktop shell, a person at a terminal, `claim.ts` — reads that file
 * once `/host/health` answers. Nothing else of this process holds it: it is NOT put in this
 * process's own environment, so `git`, `gh` and `bun` runs never inherit it; only the modules this
 * host starts are handed it (`KEHIKOT_LAUNCH_SECRET`, `launch.ts`).
 *
 * ## Who carries what
 *
 *  - a program (an agent at `/mcp`, a module's server, a script) sends `Authorization: Bearer <secret>`;
 *  - the person's page is given an HttpOnly, SameSite=Strict cookie derived from the secret once it was
 *    opened at `/?kehikot-launch=<code>` (`launchLanding`), plus a nonce for its writes (`PageNonces`);
 *  - this host, calling a module or its own door, adds the bearer itself (`launchingFetch`) — except
 *    when it relays somebody else's request (`relayed`), which carries only what that somebody sent.
 *
 * Never logged: neither the secret, nor the cookie, nor the launch code is printed through `console`
 * (which `hostLog.ts` copies into `host.log`). A development host prints the address to open on its
 * terminal alone (`launchAddress`), the way Jupyter prints its token.
 */

/** The header the page sends its nonce in, on every write (`PageNonces`). */
export const NONCE_HEADER = 'x-kehikot-session'

/** The `refused` mark on a page write whose nonce is missing or not this start's: the page asks for a new one. */
export const NONCE_REFUSED = 'nonce'

/** What a page write without this start's nonce is told. The page renews it and tries again, once. */
export const NONCE_REFUSAL =
  'This page’s session with Kehikot has to be renewed (Kehikot restarted, or the page has not asked yet). Nothing was done.'

/** The path the page asks for its nonce at: a POST, with the session cookie, from the page's own origin. */
export const SESSION_PATH = '/host/session'

/**
 * This start's launch secret, set once (`hostLaunch.ts`) before any module is started: handed to every
 * module this host starts in `KEHIKOT_LAUNCH_SECRET` (`launch.ts`), and to nothing else this process
 * runs. Set last over anything inherited, so a module never holds another host's — a host started from
 * a terminal inside a module's session would otherwise pass on the secret of the host that started it.
 */
let ownSecret: string | null = null
/* Whether modules are handed it: only once the launch is required (`launchRule`), because every module on protocol 2.148.0 or later fences its own doors the moment it holds the secret. */
let handed = false

export function setLaunchSecret(secret: string | null, hand = true): void {
  ownSecret = secret
  handed = hand
}

/** The host's switch for the launch: `1` holds every caller to it, `0` only carries it; unset, `REQUIRED_BY_DEFAULT`. */
export const LAUNCH_REQUIRE_ENV = 'KEHIKOT_LAUNCH_REQUIRE'

/**
 * Set to `1` by a desktop shell that opens the page at `/?kehikot-launch=<code>` (Jalez/kehikko-desktop#160):
 * the page then holds the session, and the page's rules can be held. Plumbing between the shell and this host,
 * so it keeps the shell's `KEHIKKO_` name.
 */
export const SHELL_LAUNCH_ENV = 'KEHIKKO_SHELL_LAUNCH'

/** What this release does when `KEHIKOT_LAUNCH_REQUIRE` is unset: on, since the modules and the desktop carry the key (docs/launch-secret.md §6.4). `0` is the escape hatch for one release. */
export const REQUIRED_BY_DEFAULT = true

/**
 * What this start holds callers to (docs/launch-secret.md, "The switch").
 *
 *  - `programs`: rules 6 and 8 for programs (`/mcp`, writes with no `Origin`, reads under `/host/`), and the
 *    secret handed to the modules this host starts, which then fence their own doors.
 *  - `page`: rules 7 and 8 for the page (session cookie and nonce). Only with `programs`, and in an app only
 *    when its shell opens the page with the launch code; a development host prints that address itself.
 *    Until then a program saying the page's `Origin` is not held to the launch either, exactly as before it.
 *
 * Off, the launch is carried and not asked: the file is kept, the page given its cookie and nonces, doors
 * handed their headers, and each request that would be refused is logged once (`hostLaunch.ts`).
 */
export interface LaunchRule {
  programs: boolean
  page: boolean
}

export function launchRule(env: Record<string, string | undefined>, bundled: boolean): LaunchRule {
  const said = env[LAUNCH_REQUIRE_ENV]?.trim()
  const programs = said === '1' ? true : said === '0' ? false : REQUIRED_BY_DEFAULT
  return { programs, page: programs && (!bundled || env[SHELL_LAUNCH_ENV]?.trim() === '1') }
}

/** What a door this host hands out or writes down carries: `Authorization: Bearer <this start's secret>`, or none without one. */
export function doorHeaders(secret: string | null = ownSecret): Record<string, string> {
  return launchHeaders(secret)
}

/**
 * A key for one use derived from this start's secret — HMAC-SHA256(secret, use), base64url — so a helper of
 * this host can be given a key of its own without a second secret file and without the secret itself (the
 * module host's control socket, `server/moduleHost/wire.ts`). Null before the secret is set.
 */
export function launchDerived(use: string, secret: string | null = ownSecret): string | null {
  return secret === null ? null : createHmac('sha256', secret).update(use).digest('base64url')
}

/**
 * `KEHIKOT_LAUNCH_SECRET` for a module this host starts: this start's once the launch is required, or empty
 * (never one inherited). A module run as a Worker in this process (protocol 2.177.0) is handed it through the
 * Worker's own `env` option, never by writing this process's `process.env`, which never holds it.
 */
export function secretEnv(secret: string | null = handed ? ownSecret : null): Record<string, string> {
  return { [LAUNCH_SECRET_ENV]: secret ?? '' }
}

/**
 * Write `secret` to `file`, readable only by this account: the folder 0700, the file created 0600
 * and set 0600 again (a file left by an earlier start keeps the mode it was made with, and an
 * umask can only take bits away). Awaited before the host listens, so whoever waits for
 * `/host/health` then finds this start's secret.
 */
export async function keepLaunchSecret(file: string, secret: string): Promise<void> {
  const dir = dirname(file)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await chmod(dir, 0o700)
  const handle = await open(file, 'w', 0o600)
  try {
    await handle.chmod(0o600)
    await handle.writeFile(secret)
  } finally {
    await handle.close()
  }
}

/**
 * The secret the host on this port keeps, stable across its restarts: the one in `file` when that
 * file is a secret, 0600, owned by this account, in a 0700 folder owned by this account — else a new
 * one, minted and kept (`keepLaunchSecret`). Stable so that what outlives a host start — a module
 * marked `keep`, every module of a host run from a terminal, an agent's doors — still holds the key the
 * next start asks for. Deleting the file rotates it: the next start mints another. A file anybody else
 * could have read or written is never trusted, and is replaced.
 */
export async function launchSecretFor(file: string, mint: () => string): Promise<string> {
  const kept = await trustedSecret(file)
  if (kept) return kept
  const secret = mint()
  await keepLaunchSecret(file, secret)
  return secret
}

/** The secret in `file` when it and its folder are this account's alone and it holds one; else null. */
async function trustedSecret(file: string): Promise<string | null> {
  try {
    const uid = process.getuid?.()
    const [own, folder] = await Promise.all([stat(file), stat(dirname(file))])
    const mine = (one: { uid: number }) => uid === undefined || one.uid === uid
    if (!own.isFile() || (own.mode & 0o777) !== 0o600 || !mine(own)) return null
    if ((folder.mode & 0o777) !== 0o700 || !mine(folder)) return null
    return launchSecret({ [LAUNCH_SECRET_ENV]: await readFile(file, 'utf8') })
  } catch {
    return null
  }
}

/**
 * The address a person opens to reach this host's page with a session: the page's origin, at `/`,
 * with the launch code (never the secret itself). In development the page is on Vite's port, but the
 * code is taken by this host, so the address is this host's own and the landing sends the browser on.
 */
export function launchAddress(hostOrigin: string, secret: string): string {
  return `${hostOrigin}/?${LAUNCH_PARAM}=${encodeURIComponent(launchCode(secret))}`
}

/**
 * A GET of any page address carrying `?kehikot-launch=`: the session cookie when the code is this
 * start's, and in every case a 303 to the same address without it, so the code never stays in the
 * address bar, the history or a log. `page` is the origin the page is served from (Vite's in
 * development). Null when the request carries no code.
 */
export function launchLanding(url: URL, method: string, secret: string, page: string): Response | null {
  if (method !== 'GET' && method !== 'HEAD') return null
  if (!url.searchParams.has(LAUNCH_PARAM)) return null
  const carried = url.searchParams.get(LAUNCH_PARAM)
  const rest = new URLSearchParams(url.searchParams)
  rest.delete(LAUNCH_PARAM)
  const query = rest.toString()
  const headers = new Headers({ location: `${page}${url.pathname}${query ? `?${query}` : ''}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
  if (sameLaunchCode(carried, secret)) headers.set('set-cookie', sessionCookie(secret))
  return new Response(null, { status: 303, headers })
}

/**
 * The page's nonces: one minted per page load at `POST /host/session`, held here in memory and in
 * the page's memory only (no storage), and asked of every write the page makes. What it adds to the
 * cookie: a cookie goes with every request a browser makes to 127.0.0.1, whoever's page started it;
 * the nonce goes only with the requests this host's own page's script makes. Bounded: the oldest is
 * forgotten past `max`, and a page holding a forgotten one renews it.
 */
export class PageNonces {
  readonly #held = new Set<string>()
  readonly #max: number

  constructor(max = 64) {
    this.#max = max
  }

  mint(): string {
    const nonce = crypto.randomUUID()
    this.#held.add(nonce)
    while (this.#held.size > this.#max) this.#held.delete(this.#held.values().next().value as string)
    return nonce
  }

  has(nonce: string | null | undefined): boolean {
    return typeof nonce === 'string' && this.#held.has(nonce)
  }
}

const LOOPBACK_NAMES = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** An origin with any loopback name spelled `127.0.0.1`, so a module registered at `localhost` is the same one; null when it does not parse. */
export function loopbackOrigin(origin: string): string | null {
  try {
    const url = new URL(origin)
    if (LOOPBACK_NAMES.has(url.hostname)) url.hostname = '127.0.0.1'
    return url.origin
  } catch {
    return null
  }
}

/** Set while this host relays a request that is not its own (`moduleProxy.ts`): no bearer is added to it. */
const relaying = new AsyncLocalStorage<true>()

/** Run `work` as a relay: every call it makes carries only what the relayed request carried. */
export function relayed<T>(work: () => T): T {
  return relaying.run(true, work)
}

/**
 * `fetch` that carries this host's launch secret on every call to an origin `carries` names — a
 * module's, or this host's own door — unless the call says its own `authorization`, or is made while
 * relaying (`relayed`). The one choke point, so a host→module call added later carries the secret
 * without anybody remembering to; the traffic record (`traffic.ts`) never reads a header.
 */
export function launchingFetch(inner: typeof fetch, secret: string, carries: (origin: string) => boolean): typeof fetch {
  const carrying = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    if (relaying.getStore()) return inner(input, init)
    const origin = loopbackOrigin(input instanceof Request ? input.url : String(input))
    if (origin === null || !carries(origin)) return inner(input, init)
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    if (headers.has('authorization')) return inner(input, init)
    for (const [name, value] of Object.entries(launchHeaders(secret))) headers.set(name, value)
    return inner(input, { ...init, headers })
  }
  return Object.assign(carrying, inner) as typeof fetch
}
