import { ADOPT_ROUTES } from './agents/adoptRoutes.ts'
import { ROUTE_TABLES } from './routeTables.ts'
import { pageOnlyPaths } from './base/routes.ts'

/**
 * What a request must be before this host looks at it.
 *
 * This host holds no credential, so nothing here is a check of WHO is asking.
 * It is a check of where a request came from, made once, before any route is
 * chosen, so a route added later is covered without remembering to ask.
 *
 * ## Who talks to this host
 *
 *  - **Its own page.** A browser showing the page this host serves. A browser
 *    says where a request came from (`Origin`, `Sec-Fetch-Site`) and the page
 *    it is showing cannot change what it says.
 *  - **Programs with no browser in them.** The desktop shell asking
 *    `/host/health`, another copy of this host asking `/host/hello`, this host
 *    asking its own door what it offers, an agent at `/mcp`, the scripts in
 *    `dev/` and the test suite. A program sends neither header.
 *
 * ## The rule
 *
 *  1. `Host`, when a request carries one, names this machine by a loopback
 *     name and one of this host's own ports.
 *  2. `/mcp` is for programs: a request there carries no `Origin`, no
 *     `Sec-Fetch-Site` other than `none`, and — being a POST — JSON.
 *  3. Under `/host/`, and for every request that is not a GET, HEAD or
 *     OPTIONS wherever it is addressed:
 *       - an `Origin`, when there is one, is one of the page's own;
 *       - with no `Origin`, a `Sec-Fetch-Site` is `same-origin` or `none` — and
 *         a request that changes something and carries `Sec-Fetch-Site` at all
 *         must carry the `Origin` as well;
 *       - a request that changes something and has a body says the body is
 *         JSON.
 *     With neither `Origin` nor `Sec-Fetch-Site` the request is a program's,
 *     and is answered: a browser states both on anything it sends that is not
 *     its own page talking to itself.
 *  4. A few routes are the page's alone (`PAGE_ONLY`): a press that restarts
 *     a module its registration says to keep, and what the page says about
 *     its modules' headers and about a press it was asked to make. There a
 *     program is refused too — the request carries an `Origin` of the page's
 *     and JSON, or it is not answered.
 *  5. Everything else is a GET for the page, and is answered.
 *
 * This is the only place any of that is decided. A route does not ask again.
 *
 * The rule covers GETs under `/host/` as well as writes, because several of
 * them do work when asked: `/host/modules` and `/host/quiet` sweep and may
 * start a module on an open kehikko, `/host/canvases` reconciles the kehikot
 * files and records `?open=`, `/host/watch` records what a page has open,
 * `/host/updates?fetch=1`, `/host/versions?fresh=1` and `/host/official` ask
 * a remote, and `/host/tools` asks a module's door.
 *
 * A refusal is a sentence and a status, and nothing has happened.
 */

/** The request, as much of it as the rule reads. */
export interface Asked {
  method: string
  pathname: string
  headers: Headers
}

/** What this host knows about itself, worked out once at startup. */
export interface Own {
  /** Every origin this host's page is served from. */
  origins: readonly string[]
  /** Every `Host` value this host answers to: a loopback name and one of its ports. */
  hosts: ReadonlySet<string>
}

export interface Refusal {
  status: 403 | 415
  why: string
}

/**
 * The routes only this host's page may write to. A program with no browser in
 * it is let through everywhere else; not here.
 *
 *  - `/host/restart-anyway` — a person's two presses (`anyway.ts`). There is
 *    no tool for it at the door, and a script is not a person pressing.
 *  - `/host/agent-reload` — the person saying whether agents may reload a
 *    module's page (`modules/agentReloads.ts`). An agent that could would
 *    give itself the leave it was refused.
 *  - `/host/restart-module` — a person's press on a module's Run menu
 *    (`restartModule.ts`). It stops a process and runs a program, so only the page.
 *  - `/host/stop-module` — a person's press on Stop in the modules menu
 *    (`stopModule.ts`). It stops a process, so only the page; no tool stops a module.
 *  - `/host/headers`, `/host/pressed` — a browser's word about what a frame
 *    said, and what came of a press (`headers.ts`). A module's frame is
 *    another origin, and so is every other site.
 *  - `/host/arranging` — the page saying the person started or ended a drag or a
 *    resize (`arranging.ts`). An agent's `arrange_modules` waits on it, so a program
 *    that could say "nobody is arranging" could rearrange under a hand.
 *  - `/host/inbox/report`, `/host/inbox/notice`, `/host/inbox/act`,
 *    `/host/inbox/migrate`, `/host/inbox/use` — what the page says its modules
 *    are doing, and what a person did with it: seen, put away, forgotten, and
 *    whether a module is shown in the Inbox at all (`inbox.ts`). Those acts
 *    are the person's, so no program may make them.
 *  - `/host/inbox/answer` — the person's answer to a question an item asks
 *    (protocol 2.55.0, `inboxRoutes.ts`): sent to an agent session as the
 *    person's own message, so only this page, on their press, sends it.
 *  - `/host/storage` — the storage overview (`storage.ts`): every project's
 *    folders and sizes, for the page's Storage view. Read-only; an agent asks
 *    the door's `storage` tool instead.
 *  - `/host/trackers` — a person's edit of the project's tracker sources, which
 *    writes a file that travels with the repository, and the "Check" before
 *    it, which spends their login's rate limit.
 *  - `/host/tracker/refresh` — the person's press of Refresh all: in a project
 *    whose trackers are read only on a press, the one read there is
 *    (`Trackers.refusal`). A module asks with `tracker.refresh`, an agent with
 *    `read_tracker`.
 *  - `/host/base-branch` — a person's choice of the project's base branch,
 *    which writes a file that travels with the repository and asks origin
 *    with their login.
 *  - `/host/mine/check`, `/host/mine/add`, `/host/mine/install`,
 *    `/host/mine/remove`, `/host/mine/adopt` — the person's own modules
 *    (`myModules.ts`): a repository read with their login, cloned and run on
 *    this machine, or deleted from it. A program that could add one could run
 *    any code it liked, so only a press in the page does it.
 *  - `/host/development` — "Kehikko development" (`development.ts`): whether
 *    the official modules run from Kehikot's releases or from the person's
 *    own folders. A change stops modules, points their registrations at
 *    another folder and starts them from there, so only a press does it.
 *  - `/host/unused-folders` — "Move unused folders to the Trash" (`unusedFolders.ts`): moves
 *    the person's own folders to the Trash, so only a press in the page does it.
 *  - `/host/module-settings`, `/list`, `/set`, `/file` — a module's settings
 *    (`moduleSettings.ts`). `/set` mints the pass that makes a change the
 *    person's, so a program reaching it could change a person-only setting;
 *    the reads go with it. An agent reads at the door's `module_settings`.
 *  - `/host/messages/say` — the person's own message through a module's page
 *    (protocol 2.50.0, `messageRoutes.ts`): stamped as the person's, so only
 *    this page relays it, and only for a press of theirs in the module's frame.
 *  - `/host/notices/act`, `/write`, `/reply`, `/use` — the person's acts on a project's notice board
 *    (protocol 2.114.0, `noticeRoutes.ts`): keeping what an agent posted, writing as the person, ending
 *    another's, turning a module's notices off. An agent posts and reads at the door.
 *  - `/host/connections` — the person's switches of how a kehikko's modules
 *    affect each other (`src/shared/connections.ts`). An agent reads them in
 *    `read_canvas`; only the person changes them.
 *  - `/host/updates/step-back` — the person's press of "Step back to …?"
 *    (`moduleReleases.ts`): moving a module to an older release that might
 *    misread data a newer one wrote is theirs to decide.
 *  - `/host/pinned-places` — the person's pinned places (`pinnedPlaces.ts`).
 *    An agent reads them in `my_place`; only the person pins, unpins or
 *    orders them.
 *  - `/host/kehikko-skills` — the person's skills for a kehikko
 *    (`kehikkoSkills.ts`): instructions every agent session on it loads, so
 *    only a press in the page writes one. An agent reads them with the door's
 *    `kehikko_skills` tool.
 *  - `/host/inbox/adoption`, `/afters`, `/adopt`, `/untrack`, `/undo`, `/untracked`, `/retrack` —
 *    adopting tracker items no space names (`adoptRoutes.ts`): conversation titles are read and the
 *    person's acts (an older Inbox's press, an Undo) taken only here. An agent adopts at the door's
 *    `adopt_item`, with the `/kehikko-adopt` skill.
 *  - `/host/service-calls/offer`, `/host/service-calls/start` — a module's page calling another module's
 *    service (`services.call`, `serviceCallRoutes.ts`): what the host's dialog shows, and the person's
 *    press on Start in it, which starts an agent. A conversation's own starts go through
 *    `/host/server-ask`, within the limits.
 *  - `/host/spaces/checkout` — a space's own git worktree, made when there is none (`spaceCheckout.ts`):
 *    it writes beside the project and runs git. What an agent starts in one goes through the host's own
 *    start, never through here.
 *  - `/host/spaces/finish`, `/host/spaces/reopen` — Finish and Reopen on a space (`checkoutCare.ts`): Finish
 *    asks the module that keeps worktrees to remove its folder and branch when safe. Removal is never an
 *    agent's word, so no tool reaches either: the door's `finish_space` folds a space and asks nobody to remove.
 *  - `/host/spaces/restore`, `/host/spaces/purge` — a deleted space back, and one deleted for good
 *    (`spaceLifecycle.ts`). Deleting for good is the person's only.
 *  - `/host/kehikko-settings` — a kehikko's own settings (`kehikkoSettings.ts`):
 *    which agent module is primary, and so who is handed the kehikko's shared
 *    news. Only the person chooses; no MCP tool reads or changes it.
 *  - `/host/space-kehikot` — the kehikko last looked at in each space (`spaceKehikot.ts`): what going
 *    back to a space opens. Only the page says what it showed; no MCP tool writes it.
 *  - `/host/module-addresses/check` — what the page's own self-check of the
 *    modules' frame addresses found (`moduleAddresses.ts`). Only the page
 *    checks how it reaches this host.
 */
export const PAGE_ONLY: readonly string[] = [
  /* Declared on their routes: every desk's table says which of its writes are the page's alone (`routeTables.ts`). */
  ...pageOnlyPaths(...Object.values(ROUTE_TABLES)),
  /* The adopt desk's own list of the paths it takes, every one the page's alone (`adoptRoutes.ts`). */
  ...ADOPT_ROUTES,
]

/** The names a browser on this machine reaches a loopback listener by. This host binds 127.0.0.1 only. */
const LOOPBACK = ['127.0.0.1', 'localhost'] as const

/** The origins of the desktop window itself, which loads the page from this host. */
const WINDOW_ORIGINS = ['tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost'] as const

const words = (value: string | undefined) => (value ?? '').split(/\s+/).filter(Boolean)

/**
 * Every origin this host's page is served from: where this host itself serves
 * it (`page`), what whoever started the host said (`KEHIKOT_ORIGINS` and
 * `KEHIKOT_ORIGIN`, which the desktop shell passes), and the desktop window's
 * own.
 *
 * Narrower than `originEnv` in `launch.ts`, on purpose. That list is who may
 * FRAME a module, and includes the default ports of every host on this
 * machine; this one is whose requests THIS host acts on, and another host's
 * page is not this host's.
 */
export function pageOriginsOf(env: Record<string, string | undefined>, page: readonly string[]): string[] {
  return [
    ...new Set([
      ...page,
      ...words(env.KEHIKOT_ORIGINS),
      ...words(env.KEHIKOT_ORIGIN),
      ...WINDOW_ORIGINS,
    ]),
  ]
}

/**
 * Every `Host` this host answers to: a loopback name with its own port, or
 * with the port of one of its page's loopback origins — in development the
 * page is on the next port up and its server passes `Host` through unchanged.
 */
export function ownHosts(port: number, origins: readonly string[]): Set<string> {
  const ports = new Set<string>([String(port)])
  for (const origin of origins) {
    let url: URL
    try {
      url = new URL(origin)
    } catch {
      continue
    }
    if (url.protocol !== 'http:' || !(LOOPBACK as readonly string[]).includes(url.hostname)) continue
    ports.add(url.port || '80')
  }
  const hosts = new Set<string>()
  for (const name of LOOPBACK) for (const one of ports) hosts.add(`${name}:${one}`)
  return hosts
}

export function own(env: Record<string, string | undefined>, port: number, page: readonly string[]): Own {
  const origins = pageOriginsOf(env, page)
  return { origins, hosts: ownHosts(port, origins) }
}

/** Whether the headers say the body is JSON. */
export function saysJson(headers: Headers): boolean {
  const type = ((headers.get('content-type') ?? '').toLowerCase().split(';')[0] ?? '').trim()
  return type === 'application/json'
}

/** Whether a request has a body at all, by what it says about one. */
export function hasBody(headers: Headers): boolean {
  if (headers.has('transfer-encoding')) return true
  const length = headers.get('content-length')
  /* A length that is not a plain zero is treated as a body, including one that does not parse. */
  return length !== null && length.trim() !== '0'
}

/** GET, HEAD and OPTIONS ask; everything else may change something. */
export function changes(method: string): boolean {
  const verb = method.toUpperCase()
  return verb !== 'GET' && verb !== 'HEAD' && verb !== 'OPTIONS'
}

const NOT_HERE: Refusal = {
  status: 403,
  why: 'This host answers at its own address on this machine, and this request named another. Nothing was done.',
}
const NOT_THE_PAGE: Refusal = {
  status: 403,
  why: 'This host answers its own page and programs on this machine, and this request came from neither. Nothing was done.',
}
const NOT_A_PROGRAM: Refusal = {
  status: 403,
  why: 'This door is for programs and not for pages: a request to it comes from no page. Nothing was done.',
}
const NOT_A_PRESS: Refusal = {
  status: 403,
  why: 'Only this host’s own page says this, and this request did not come from there. Nothing was done.',
}
const NOT_JSON: Refusal = {
  status: 415,
  why: 'A request that changes something here says its body is JSON (content-type: application/json). Nothing was done.',
}

/** Why this request is not answered, or null when it is. Reads headers only; touches nothing. */
export function refusal(asked: Asked, self: Own): Refusal | null {
  const { headers } = asked
  const writes = changes(asked.method)

  /* 1. Addressed to this host by its own name. A program that sends no `Host`
        at all (HTTP/1.0) is not a browser, and is let on to the rest. */
  const host = headers.get('host')
  if (host !== null && !self.hosts.has(host.trim().toLowerCase())) return NOT_HERE

  const origin = headers.get('origin')
  const site = headers.get('sec-fetch-site')?.trim().toLowerCase() ?? null

  /* 2. The door. */
  if (asked.pathname === '/mcp') {
    if (origin !== null) return NOT_A_PROGRAM
    if (site !== null && site !== 'none') return NOT_A_PROGRAM
    if (writes && !saysJson(headers)) return NOT_JSON
    return null
  }

  /* 5. A GET for the page. */
  if (!writes && !asked.pathname.startsWith('/host/')) return null

  /* 3. The page's vocabulary, and anything that may change something. */
  if (origin !== null) {
    if (!self.origins.includes(origin)) return NOT_THE_PAGE
  } else if (site !== null) {
    /* A browser, saying only how the request relates to the page that sent it.
       One that changes something states the origin too, so its absence is not
       taken on trust. */
    if (writes) return NOT_THE_PAGE
    if (site !== 'same-origin' && site !== 'none') return NOT_THE_PAGE
  }
  /* 4. The page's alone: a program is not let through, and neither is anything but JSON. */
  if (writes && PAGE_ONLY.includes(asked.pathname) && !pressedInThePage(headers, self.origins)) return NOT_A_PRESS
  if (writes && hasBody(headers) && !saysJson(headers)) return NOT_JSON
  return null
}

/**
 * Whether a request is a press in this host's page and nothing else: a browser
 * said it came from one of the page's origins, and it is JSON. What `refusal`
 * asks of the routes in `PAGE_ONLY`.
 */
function pressedInThePage(headers: Headers, origins: readonly string[]): boolean {
  const origin = headers.get('origin')
  return origin !== null && origins.includes(origin) && saysJson(headers)
}
