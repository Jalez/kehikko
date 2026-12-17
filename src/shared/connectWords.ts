/**
 * The words and paths of connected apps that the page needs and the server shares, apart from the schemas and
 * the sentences in `connect.ts` (which only the server reads), so the Connected apps page does not carry them.
 */

/** Where an app speaks: programs only, held to the app's own token (`guard.ts`). */
export const CONNECT_PREFIX = '/connect/v1/'
export const CONNECT_PATHS = {
  hello: '/connect/v1/hello',
  events: '/connect/v1/events',
} as const

/** What the host keeps of an app, as the page is shown it: never a token, never its hash. */
export interface ConnectedApp {
  id: string
  /** The name the person gave it. */
  name: string
  /** What it calls itself in its last hello, if it has said hello. */
  said: string | null
  version: string | null
  /** The project ids it may deliver to; the first is its home, where its unplaced events arrive. */
  projects: number[]
  /** What it said it sends (`helloSchema` in `connect.ts`). */
  kinds: { kind: string; summary: string; severity?: 'needs-you' | 'fyi'; fields?: Record<string, string> }[]
  created: number
  lastAt: number | null
  events: number
}

/** The ways an event is delivered. */
export type Delivery = 'inbox' | 'agents'

/**
 * Where an app's kind goes (`docs/kehikot-connector.md` §2), as the page is shown it: one row per kind the app said
 * or sent, or has a route for, and `*` for its other kinds. Spaces are said as `a/b`, Root as `/`.
 */
export interface RouteRow {
  kind: string
  /** What is known of it, in words: how many came and when, or that none has. */
  said: string
  /** Null: no route. No route, or one with no spaces: its own target, else the Inbox under Arrived. */
  route: { spaces: string[]; to: Delivery[]; start: boolean } | null
}

/** An app on Settings › Connected apps: what the host keeps of it, its rows, and the spaces it may be routed to. */
export type ConnectedAppShown = ConnectedApp & { rows: RouteRow[]; spaces: { path: string; name: string }[] }

