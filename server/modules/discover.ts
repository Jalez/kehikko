import {
  buildStamp,
  fitOf,
  fitSaid,
  LIMITS,
  manifestSchema,
  helpOf,
  introOf,
  type Guard,
  type Intro,
  type Help,
  PACKAGE_VERSION,
  PROTOCOL,
  readBuild,
  WELL_KNOWN,
  type Build,
  type Manifest,
  type ModuleCondition,
} from 'kehikot-module-protocol'
import type { Lifecycle } from './lifecycle.ts'
import type { Registration } from './registrations.ts'
import { silenceOf, slowSaid } from './liveness.ts'
import { formerRegistration } from '../projects/formerName.ts'
import { isReservedId, reservedSaid } from '../../src/shared/hostIds.ts'
import { moduleIconFor } from '../../src/shared/moduleIcon.ts'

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
   * When this host started the process that is there, in ms. Absent for one it
   * did not start. The page gives a module a new document when this changes
   * under a frame that stayed mounted. Set in `server.ts`.
   */
  run?: number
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
  /**
   * A fresh frame code for this module (protocol 2.151.0, `frameCode`): the page opens a frame with it, so
   * the module prints its ticket and sets its own session cookie. Single-use, at most a minute, made per
   * answer and never kept or logged. Absent without a launch secret.
   */
  frameCode?: string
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

/** How long the host waits for a manifest before calling the program silent. */
export const MANIFEST_TIMEOUT_MS = 2500

/**
 * Fetch one manifest, bounded in both time and size.
 *
 * Bounded in time because a program that accepts a connection and then never
 * writes is the exact failure `silent` exists to name, and a host without a
 * deadline would hang on it rather than report it. Bounded in size because
 * `LIMITS.MANIFEST_BYTES` is the protocol's own answer to "as much of a
 * document as anyone should read from a stranger on a port", and reading past
 * it would mean the bounds inside the schema were guarding a string the host
 * had already committed a megabyte to holding.
 */
export async function fetchManifest(
  origin: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = MANIFEST_TIMEOUT_MS,
): Promise<{ ok: true; text: string } | { ok: false; why: string; reached: boolean; waitedMs?: number }> {
  /* One path: the protocol's well-known manifest. */
  const path = WELL_KNOWN
  const url = new URL(path, origin).toString()
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), timeoutMs)
  try {
    const response = await fetchImpl(url, {
      signal: abort.signal,
      headers: { accept: 'application/json' },
      redirect: 'error',
    })
    if (!response.ok) {
      return { ok: false, why: `answered ${response.status} at ${path}`, reached: true }
    }
    const text = await response.text()
    if (text.length > LIMITS.MANIFEST_BYTES) {
      return { ok: false, why: `served more than ${LIMITS.MANIFEST_BYTES} bytes at ${path}`, reached: true }
    }
    return { ok: true, text }
  } catch (error) {
    /* Slow or not running, by the one rule (`liveness.ts`). A connection that
       opened and then went quiet: something IS there, it took the socket.
       Reported as reached for the same reason the sentence says "did not answer
       within" rather than "nothing is answering" — see `Presence.reached` for
       what turns on the difference. */
    if (silenceOf(error) === 'slow') return { ok: false, why: `did not answer within ${timeoutMs}ms`, reached: true, waitedMs: timeoutMs }
    return { ok: false, why: 'nothing is answering', reached: false }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Resolve one URL out of a manifest against the origin the manifest came from,
 * and refuse it if it leaves.
 *
 * The protocol package is explicit that it does not do this and cannot: it
 * never sees the origin. It is the host's, and it is the check that stops a
 * module using the host as a lever — pointing `entry` at somebody else's page
 * so the host frames it, or `health` at somebody else's server so the host
 * polls it. A module gets to describe itself; it does not get to describe
 * anybody else.
 */
export function resolveOnOrigin(value: string, origin: string): string | null {
  let resolved: URL
  try {
    resolved = new URL(value, origin)
  } catch {
    return null
  }
  return resolved.origin === new URL(origin).origin ? resolved.toString() : null
}

/**
 * The whole decision about one registration, as one function over one fetch.
 *
 * Read the returns in order; they are the four things that can be true, and the
 * comments say why three of them are spelled `silent`.
 */
/** The name a document gives, at most as long as a name is; the id when it gives none. */
const nameOr = (named: unknown, id: string): string => (typeof named === 'string' && named.trim() ? named.trim().slice(0, LIMITS.NAME) : id)

/**
 * The build a served manifest states, as one token, or null when it states
 * none or cannot be read. For the watch, which asks for the manifest anyway:
 * a different token at the same address is another process answering there.
 */
export function stampOf(manifestText: string): string | null {
  try {
    const build = readBuild((JSON.parse(manifestText) as { build?: unknown } | null)?.build)
    return build ? buildStamp(build) : null
  } catch {
    return null
  }
}

export async function look(
  registration: Registration,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = MANIFEST_TIMEOUT_MS,
): Promise<Presence> {
  const { id, at } = { id: registration.id, at: registration.url }

  /* One of the host's own ids: nothing at that address is asked, and nothing there is framed. A
     registration so named is refused before this (`registrations.ts`). */
  if (isReservedId(id)) return { id, at, condition: 'silent', reached: false, refused: true, remedy: true, line: reservedSaid(id) }

  const got = await fetchManifest(at, fetchImpl, timeoutMs)
  if (!got.ok) {
    /* It took the connection and did not answer in time: it is running and
       slow (`liveness.ts`), and saying "not running" of it would be false. */
    if (got.waitedMs !== undefined) return { id, at, condition: 'silent', reached: true, line: slowSaid(id, at, got.waitedMs) }
    /* Nothing answered. This is the common case and the one the wording has to
       carry: a program that is not running looks exactly like a program that was
       never installed, and the difference between them is the difference between
       pressing start and searching the internet for something that does not
       exist. So the sentence names the address, says the host expected a module
       there, and says it is not running rather than not found. */
    return {
      id,
      at,
      condition: 'silent',
      reached: got.reached,
      line: `${id} is registered at ${at} and ${got.why}. It is not running — it has not gone missing.`,
    }
  }

  let raw: unknown
  try {
    raw = JSON.parse(got.text)
  } catch {
    /* Something is listening and it is not a module.

       Spelled `silent` rather than given a fourth word, because the three
       conditions are a vocabulary a person learns once and a fourth would be
       one more thing to learn for a case that is nearly always a typo in a port
       number. What the host owes here is not a new word but a true sentence,
       and the sentence says exactly what happened: something answered, and it
       was not this. */
    return {
      id,
      at,
      condition: 'silent',
      reached: true,
      served: true,
      line: `Something is answering at ${at}, but what it served at ${WELL_KNOWN} is not JSON. No module here answers as ${id}.`,
    }
  }

  const parsed = manifestSchema.safeParse(raw)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    const where = first?.path.length ? first.path.join('.') : 'the document'
    /* The program that answered calls itself what the registration calls it:
       this IS the module, and what is wrong is what it says about itself. The
       protocol's sentence (for a missing parts declaration, the whole of
       `partsDeclaration`) is carried as written — it says what to add. */
    if (typeof raw === 'object' && raw !== null && (raw as { id?: unknown }).id === id) {
      /* A module built with a newer protocol can serve a manifest this host's
         schema refuses (a 2.21 skill need on a 2.20 host was one). When the
         protocol says the host is the one behind, that is the thing to say. */
      const named = (raw as { name?: unknown }).name
      const name = nameOr(named, id)
      const fit = fitFor(raw, name)
      if (fit?.kind === 'host-too-old') {
        const protocol = (raw as { protocol?: unknown }).protocol
        const declared = (raw as { declares?: { protocol?: unknown } }).declares?.protocol
        return {
          id,
          at,
          condition: 'incompatible',
          reached: true,
          name,
          line: fit.line,
          protocols: {
            host: PROTOCOL,
            module: typeof protocol === 'number' ? protocol : null,
            range: typeof declared === 'string' ? declared.slice(0, LIMITS.RANGE) : `>=${PROTOCOL}`,
          },
          fit,
        }
      }
      const why = (first?.message ?? 'malformed').replace(/\.$/, '')
      return {
        id,
        at,
        condition: 'silent',
        reached: true,
        served: true,
        refused: true,
        line: `${id} is running at ${at}, but this host cannot use its manifest: ${where} — ${why}.`,
      }
    }
    return {
      id,
      at,
      condition: 'silent',
      reached: true,
      served: true,
      line: `Something is answering at ${at}, but its manifest is not one this host can read: ${where} — ${first?.message ?? 'malformed'}. No module here answers as ${id}.`,
    }
  }

  const manifest = parsed.data
  const range = manifest.declares.protocol
  const tags = tagsOf(manifest)

  /* Whether the module and this host fit (`fitOf`, protocol 2.22.0): the
     protocol number and range — both have to include this host, since a
     permissive range from a module built against protocol 9 is not an argument
     for anything — and then what the manifest's declarations need against this
     host's protocol package. Worked out from the raw JSON, so a declaration
     this host's schema strips still counts. Said in the protocol's words, which
     name the side that is behind. */
  const fit = fitFor(raw, manifest.name)
  if (fit) {
    return {
      id,
      at,
      condition: 'incompatible',
      reached: true,
      name: manifest.name,
      summary: manifest.summary,
      tags,
      icon: moduleIconFor(manifest.icon, null),
      line: fit.line,
      protocols: { host: PROTOCOL, module: manifest.protocol, range },
      fit,
    }
  }

  /* The id in the manifest is the module's own claim about its name. The
     registration's file name is the person's. They disagreeing is a fault worth
     naming rather than an impersonation to defend against — the host never
     identifies a module by a string it was handed — but a host that framed it
     silently would be showing a program under a name nobody chose for it. */
  if (manifest.id !== id) {
    /* One mismatch the host can name the fix for: a registration file from
       before the app was renamed (`formerName.ts`). Starting it again would
       not help, so the sentence is the whole of what to do. */
    const former = formerRegistration(registration, manifest.id)
    if (former) return { id, at, condition: 'silent', reached: true, served: true, remedy: true, line: former }
    return {
      id,
      at,
      condition: 'silent',
      reached: true,
      served: true,
      line: `The program at ${at} calls itself ${manifest.id}, and the registration here is for ${id}. Nothing answers as ${id}.`,
    }
  }

  const entry = resolveOnOrigin(manifest.entry, at)
  if (!entry) {
    return {
      id,
      at,
      condition: 'silent',
      reached: true,
      served: true,
      line: `${manifest.name} points its page at ${manifest.entry}, which is not on ${at}. A module may describe itself and not somebody else, so there is nothing here to frame.`,
    }
  }

  return {
    id,
    at,
    condition: 'ready',
    reached: true,
    name: manifest.name,
    summary: manifest.summary,
    tags,
    icon: moduleIconFor(manifest.icon, null),
    line: manifest.summary || `${manifest.name} ${manifest.version}`,
    protocols: { host: PROTOCOL, module: manifest.protocol, range },
    module: {
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      dataVersion: manifest.dataVersion,
      summary: manifest.summary,
      tags,
      /**
       * What this module says its presence obliges an agent to do.
       *
       * Carried, never read here. The canvas composes it into the prompt every
       * agent on a kehikko is handed, attributed to the module that said it —
       * because a host can vouch that a module said something and never that it
       * is true.
       *
       * How this came to be missing is worth recording, because it is the same
       * lesson three modules learned today. Everything below is a LIST OF NAMED
       * FIELDS, and a list silently falls behind. The module served `guidance`
       * correctly; the host fetched it, parsed it, and then built an object
       * without it — so the field arrived and vanished with nothing erroring
       * anywhere, and it took reading the served manifest side by side with the
       * host's own answer to see it. The URLs below genuinely must be named,
       * since each is resolved against the origin, but every plain field here
       * is a candidate for the same quiet loss.
       */
      guidance: manifest.guidance,
      entry,
      /* Every other URL gets the same treatment as `entry`, and each is dropped
         rather than refusing the whole module: an icon pointing somewhere else
         is a module with no icon, which is a module. `health` is carried,
         resolved, even though nothing polls it yet — the protocol package makes
         the argument for carrying it and it is right: the alternative is
         re-reading the raw JSON later, which is how a second, looser check gets
         written. */
      /* A key of the protocol's `MODULE_ICONS` (2.14.0), or null. Not a URL:
         the field once was read as one and resolved like `health`, and nothing
         drew it; a module's icon is now a name the host draws from its own set,
         so nothing a manifest says here is ever fetched. */
      icon: moduleIconFor(manifest.icon, null),
      health: manifest.health ? resolveOnOrigin(manifest.health, at) : null,
      mcp: manifest.mcp
        ? (() => {
            const url = resolveOnOrigin(manifest.mcp.url, at)
            return url
              ? {
                  url,
                  transport: manifest.mcp.transport,
                  about: manifest.mcp.about,
                  ...(manifest.mcp.as ? { as: manifest.mcp.as } : {}),
                  /* The kinds its door can show or answer for: what a skill's `{ subject }` need is met by (protocol 2.21.0). */
                  ...(manifest.mcp.subjects.length ? { subjects: manifest.mcp.subjects.map((one) => ({ kind: one.kind })) } : {}),
                }
              : null
          })()
        : null,
      modes: manifest.modes,
      extensions: manifest.extensions,
      reacts: manifest.reacts,
      ...(manifest.shows?.length ? { shows: [...manifest.shows] } : {}),
      ...(manifest.events?.length ? { events: manifest.events.map((one) => ({ ...one })) } : {}),
      ...(manifest.opens ? { opens: [...manifest.opens] } : {}),
      ...(manifest.holds ? { holds: [...manifest.holds] } : {}),
      /* The services it provides to other modules (protocol 2.81.0), descriptors as it said them: `services.find`. */
      ...(manifest.services ? { services: { ...manifest.services } } : {}),
      ...(manifest.reveal ? { reveal: manifest.reveal } : {}),
      ...(manifest.agentSays ? { agentSays: manifest.agentSays } : {}),
      ...(manifest.absentSays ? { absentSays: manifest.absentSays } : {}),
      ...(manifest.guards?.length ? { guards: manifest.guards.map((one) => ({ ...one })) } : {}),
      ...(helpOf(manifest) ? { help: helpOf(manifest)! } : {}),
      ...(introOf(manifest) ? { intro: introOf(manifest)! } : {}),
      declares: manifest.declares,
      build: manifest.build ?? null,
    },
  }
}
