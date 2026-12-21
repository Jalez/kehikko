import {
  fitOf, fitSaid, type Guard, type Intro, type Help, PACKAGE_VERSION, PROTOCOL, type Build, type Manifest, type ModuleCondition,
} from 'kehikot-module-protocol'
import type { Lifecycle } from './lifecycle.ts'

/**
 * Ask each registered program what it is, and decide whether it can be
 * honoured.
 *
 * This runs on the server rather than in the page, and not for tidiness. A
 * module answers on its own origin; a page fetching `/.well-known/...` across
 * that boundary needs the module to have opted into CORS, and a module author
 * who has not thought about CORS would be a module that "does not exist"
 * according to a host that never reached it. The server has no such boundary,
 * so the one place a manifest is read is the one place that can read every
 * manifest.
 *
 * Everything below is the host's own decision, made over material the module
 * cannot reach: which origin the document arrived from, how many bytes it was
 * allowed to be, how long it was allowed to take. The protocol package supplies
 * the shapes and the reading (`manifestSchema`, `speaks`); it supplies none of
 * this, on purpose, and a host that imported a decision from it would be
 * importing a decision a module author can publish a patched copy of.
 */

/**
 * What the host concluded about one registered program.
 *
 * `condition` is one of the protocol's three words and nothing else, because
 * three words that a person can learn are worth more than an accurate taxonomy
 * they cannot. `line` is the sentence shown beside it, and it is where every
 * distinction the three words cannot carry actually lives.
 */
export interface Presence {
  id: string
  /** The origin the registration named. Always shown: it is where to go looking. */
  at: string
  condition: ModuleCondition
  /** The sentence the host puts on screen. Written here so there is one of it. */
  line: string
  /**
   * Whether anything at all was there — a socket that accepted, at minimum.
   *
   * Not shown anywhere and not a fourth condition. It exists because three
   * different failures are spelled `silent` and only ONE of them means the
   * address is empty: a program answering 404, a program serving something that
   * is not a manifest, and a program that calls itself by another name are all
   * `silent` and all of them are a process holding that port.
   *
   * The lifecycle policy needs the distinction and nothing else does. Starting
   * a module whose port has been taken by its neighbour would spawn a server
   * that cannot bind and dies, once per sweep, forever — a host quietly running
   * programs in a loop, which is the exact failure `launch.ts` was written to
   * make impossible. See `server/modules/lifecycle.ts`.
   */
  reached: boolean
  /**
   * Set on a `silent` presence when a document came back from the address and
   * the sentence is about THAT — not JSON, not a manifest, a manifest this
   * host refuses, another id, a page on another origin. Absent when nothing
   * was read (nothing listening, no answer in time, a 404).
   *
   * For `server.ts`, which replaces the sentence of a module it started that
   * "has not answered": it must not when one did, and what it served is the
   * whole fault. See `silentSaid` in `lifecycle.ts`.
   */
  served?: true
  /** Set on a `silent` presence that took the connection and did not answer in time (`slowSaid`): busy, not stopped. */
  busy?: true
  /**
   * What this host has lately DONE to the program — started it, or stopped it.
   *
   * Never set in this file, and that is the point of it being separate from
   * `condition`. A condition is what the host found out by asking; this is what
   * the host itself did, and only `server.ts` knows. See `lifecycle.ts` for
   * why it is not a fourth condition.
   */
  lifecycle?: Lifecycle
  /**
   * The last lines a module this host started printed, when that start failed
   * or has not answered. Set in `server.ts` beside `lifecycle`, never here.
   */
  detail?: string[]
  /**
   * When this host started the process that is there, in ms; absent for one it did not start. The
   * page gives a module a new document when this changes under a mounted frame. Set in `server.ts`.
   */
  run?: number
  again?: number // when the host starts it again by itself (`Recovery`); set in `told`
  /**
   * What the module calls itself, when the host got far enough to find out.
   *
   * Carried separately from `module`, which exists only for a module that will
   * actually be framed. An incompatible module has a name — the host read its
   * manifest, that is HOW it knows the module is incompatible — and putting the
   * registration id on the container instead would mean the header and the sentence
   * under it naming the same program two different ways.
   */
  name?: string
  /**
   * What the module is, in its own line, and the categories it files itself
   * under. Beside `name` and for its reason: the module list describes and
   * groups every registered module, and most of them are not answering. Read
   * off the manifest when there was one; filled from what the host remembers
   * (`known.ts`) when there was not.
   */
  summary?: string
  tags?: string[]
  /**
   * The icon the module is drawn with (protocol 2.14.0): a key of
   * `MODULE_ICONS`, or null for none. Read off the manifest here, and only a
   * key — never a path or URL, never fetched. `server.ts` then fills it from
   * what the host remembers and, failing that, from the official list
   * (`moduleIconFor`), so the page draws what arrives.
   */
  icon?: string | null
  /**
   * What the host knows the module reacts to when it is NOT answering: remembered from the last
   * manifest it served (`known.ts`), else written on the official list. Only on a presence with no
   * `module`. It lets a placed Browser that is still starting count as a module that shows pages
   * (`reacts: ['address']`), so a web address waits for it. Never what a running module says now.
   */
  reactsKnown?: string[]
  /** Present exactly when the condition is `ready`. URLs already resolved. */
  module?: FramedModule
  /**
   * Set when the registered module itself answered and its manifest is one
   * this host will not read — since protocol 1.0.0 that includes a manifest
   * that neither reacts to the parts of an epic nor says why it has none
   * (`partless`). Still `silent` (nothing can be framed), but it is not an
   * address held by something else, and starting it again changes nothing:
   * the page says to update the module instead. See `attention`.
   */
  refused?: true
  /**
   * Set when `line` already ends with what to do and nothing is to be added to
   * it — no "start the module again", no press: what is wrong is a file, and
   * the sentence names it. See `attention` in `src/host/moduleMenu.ts`.
   */
  remedy?: true
  /** Both numbers, whenever the host had both. The reason `incompatible` is legible. */
  protocols?: { host: number; module: number | null; range: string }
  /**
   * Set on an `incompatible` module, when the protocol (`fitOf`, 2.22.0) says
   * which side is behind: `host-too-old` — the module needs a newer Kehikot —
   * or `module-too-old`. `title`, `line` and `action` are the protocol's words
   * (`fitSaid`); `line` is the presence's `line` too. The container draws them
   * in place of the page, the modules list marks the row with them, and
   * `read_canvas` says them. All text: the module's name is in them as written.
   */
  fit?: PresenceFit
}

/** What the host says about a module that does not fit it. See `Presence.fit`. */
export interface PresenceFit {
  kind: 'host-too-old' | 'module-too-old'
  title: string
  line: string
  action: string
  /** The protocol package version that has what the module needs; null when nothing can say. */
  since: string | null
}

/**
 * Whether a served manifest fits this host, from the raw JSON (so a
 * declaration this host's schema would strip still counts). Null when it fits.
 */
export function fitFor(raw: unknown, name: string): PresenceFit | null {
  const fit = fitOf(raw, { version: PACKAGE_VERSION, protocol: PROTOCOL })
  const said = fitSaid(fit, name)
  if (fit.fit === 'fits' || !said) return null
  return { kind: fit.fit, ...said, since: fit.fit === 'host-too-old' ? fit.since : null }
}

/** A manifest the host will honour, with every URL resolved and re-checked. */
export interface FramedModule {
  id: string
  name: string
  version: string
  /**
   * The format the module writes its project data in — the protocol's
   * `dataVersion`, 1 when the manifest is silent. Carried for the data guard
   * on pinned versions; see `server/base/dataVersions.ts`.
   */
  dataVersion: number
  summary: string
  /** The categories the module files itself under, most fitting first. See `tagsOf`. */
  tags: string[]
  /** What this module says its presence obliges an agent to do. */
  guidance: string
  /** Absolute, on the module's own origin, ready to be a frame's `src`. */
  entry: string
  /**
   * The module's stable frame address on this host (`src/shared/moduleAddress.ts`), when the host
   * gives it one. Never set here: `server.ts` adds it to the page's view. The page frames the
   * module there, on `entry`'s path, once its self-check reached the host at such an address.
   */
  address?: string
  /** The manifest's icon when it is a key of `MODULE_ICONS` (protocol 2.14.0); null otherwise. Never a URL. */
  icon: string | null
  health: string | null
  /** `as` is the name the module asks its door to be registered under, when it says one. */
  mcp: { url: string; transport: string; about: string; as?: string; subjects?: { kind: string }[] } | null
  modes: Manifest['modes']
  extensions: Manifest['extensions']
  /**
   * What the module says it REACTS to, out of the context every frame is sent.
   *
   * Carried, and carried for one purpose: the page draws it in the modules
   * list. Nothing in this server or in the page reads it to decide anything —
   * see the essay on `reacts` in the protocol's `manifest.ts`. The context is
   * composed once per canvas and broadcast whole, and a host that narrowed it
   * to the frames which had declared an interest would have turned a line of
   * documentation into a permission over something it was already sending.
   */
  reacts: Manifest['reacts']
  /** What the module can be asked to show (protocol 2.28.0): who is told `context.show`. Absent: nothing. */
  shows?: string[]
  /** The Inbox events the module declares (protocol 2.31.0): what an item's `event` is held to, and what Settings lists. Absent: none. */
  events?: { id: string; says: string; state: 'working' | 'attention' | 'done'; sound?: string }[]
  /** What the module can open when the host points the canvas at it (protocol 2.33.0): `file`. Absent: nothing. */
  opens?: string[]
  /** The services it provides to other modules, each with its descriptor (protocol 2.81.0). Absent: none. */
  services?: Record<string, unknown>
  /** What a restart of the module ends (protocol 2.33.0): `live-sessions`. Absent: it says nothing. */
  holds?: string[]
  /** What the module says to agent sessions on a kehikko it is on (protocol 2.36.0). Absent: it says nothing; its summary stands in. */
  agentSays?: string
  /** What it says to agent sessions on a kehikko it is NOT on (protocol 2.36.0). Absent: nothing. */
  absentSays?: string
  /** The shell commands it guards in agent sessions on a kehikko it is placed on (protocol 2.61.0). Absent: none. */
  guards?: Guard[]
  /** How to use the module, for a person (protocol 2.52.0): plain text the page draws as headings and bullets. Absent: none, and no "How to use". */
  help?: Help
  /** The module's own introduction (protocol 2.57.0), as `introOf` read it. */
  intro?: Intro
  declares: Manifest['declares']
  /**
   * What the server answering now is built from: its version, the commit it
   * started on, when the process started, and the protocol package it has.
   * Null for a module from before build identities, which is never called
   * stale on the strength of it. See `stale.ts` and `src/host/standing.ts`.
   */
  build: Build | null
}

/**
 * The tags a manifest gives, each once, in the order it gave them.
 *
 * Off the PARSED manifest: `tags` is `manifestSchema`'s since protocol 0.28,
 * with its bounds (`LIMITS.TAG`, `LIMITS.TAGS`). This host used to read the
 * raw document itself with those bounds restated, because it was locked to a
 * protocol whose schema dropped the field. What is left is the one thing the
 * schema does not do: a word said twice is one category.
 *
 * One thing changed with the lock and is worth knowing. The host's own reading
 * turned a `tags` it could not read into no tags; the protocol's schema
 * refuses the manifest, so such a module is now `silent`, with a sentence
 * naming `tags` — the same as for any other field it cannot read.
 */
export function tagsOf(manifest: Pick<Manifest, 'tags'>): string[] {
  return [...new Set(manifest.tags)]
}
