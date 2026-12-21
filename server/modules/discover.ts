import { LIMITS, manifestSchema, helpOf, introOf, PROTOCOL, WELL_KNOWN } from 'kehikot-module-protocol'
import type { Registration } from './registrations.ts'
import { ownFetch, silenceOf, slowSaid } from './liveness.ts'
import { formerRegistration } from '../projects/formerName.ts'
import { isReservedId, reservedSaid } from '../../src/shared/hostIds.ts'
import { moduleIconFor } from '../../src/shared/moduleIcon.ts'
import { type Presence, fitFor, tagsOf } from './presence.ts'
export { type Presence, type PresenceFit, fitFor, type FramedModule, tagsOf } from './presence.ts'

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
 * had already committed a megabyte to holding. (`ownFetch`: its own connection.)
 */
export async function fetchManifest(
  origin: string,
  fetchImpl: typeof fetch = ownFetch,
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

export async function look(
  registration: Registration,
  fetchImpl: typeof fetch = ownFetch,
  timeoutMs = MANIFEST_TIMEOUT_MS,
): Promise<Presence> {
  const { id, at } = { id: registration.id, at: registration.url }

  /* One of the host's own ids: nothing at that address is asked, and nothing there is framed. A
     registration so named is refused before this (`registrations.ts`). */
  if (isReservedId(id)) return { id, at, condition: 'silent', reached: false, refused: true, remedy: true, line: reservedSaid(id) }

  const got = await fetchManifest(at, fetchImpl, timeoutMs)
  if (!got.ok) {
    /* It took the connection and did not answer in time: running and slow (`liveness.ts`), never "not running". */
    if (got.waitedMs !== undefined) return { id, at, condition: 'silent', reached: true, busy: true, line: slowSaid(id, at, got.waitedMs) }
    /* Nothing answered. This is the common case and the one the wording has to carry: a program
       that is not running looks exactly like a program that was never installed, and the difference
       between them is the difference between pressing start and searching the internet for
       something that does not exist. So the sentence names the address, says the host expected a
       module there, and says it is not running rather than not found. */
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
  if (!parsed.success) return invalidManifest(id, at, raw, parsed)

  return checkedManifest(id, at, registration, raw, parsed.data)

}

function invalidManifest(id: string, at: string, raw: unknown, parsed: Extract<ReturnType<typeof manifestSchema.safeParse>, { success: false }>): Presence {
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

function checkedManifest(id: string, at: string, registration: Registration, raw: unknown, manifest: ValidManifest): Presence {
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
  return readyPresence(id, at, manifest, range, tags, entry)
}

type ValidManifest = ReturnType<typeof manifestSchema.parse>

function readyPresence(id: string, at: string, manifest: ValidManifest, range: ValidManifest['declares']['protocol'], tags: ReturnType<typeof tagsOf>, entry: string): Presence {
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
      ...manifestLinks(manifest, at),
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

function manifestLinks(manifest: ValidManifest, at: string) {
  return {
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
  }
}
