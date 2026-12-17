import { json, routes, type Desk, type RouteTable } from '../base/routes.ts'
import { untraced } from '../base/trafficContext.ts'
import type { LocalProject } from './nearbyProjects.ts'
import { ordinaryWords } from './ordinaryWords.ts'
import { capitalised, finder, spelledIn } from './publicNames.ts'
import type { Runner } from '../git/versions.ts'

/**
 * `POST /host/public-text`: whether a text about to be posted names another of the person's projects.
 *
 * An agent module's hook asks before its agent posts to a repository (a pull request, a comment, a
 * push). In: the text, by field, and the repository it goes to. Out: the fields and line numbers that
 * name a project, and nothing else. The names are the person's: they are read when asked, live in
 * this one call, and are in no answer, log, file or row of the traffic record (`untraced`: a lookup's
 * path is a repository's name). What GitHub said of a repository is kept in memory for `KEPT_MS`.
 *
 * Not looked for: the repository the text goes to, and a project whose GitHub repository is public.
 * What cannot be learned is taken as the stricter: a project is private, and the place it goes public.
 */
export const PUBLIC_TEXT_ROUTES = {
  judge: { method: 'POST', path: '/host/public-text' },
} as const satisfies RouteTable

/** The most characters one call carries, all fields together: a bigger text is sent in parts. */
export const TEXT_MOST = 1_000_000
const FIELDS_MOST = 5_000
const FIELD_MOST = 300
const KEPT_MS = 10 * 60_000
/** How long `gh` has, then the public page: together less than the 12 s an agent's hook waits, the target's own lookup included. */
const LOOKUP_MS = 3_000
const PAGE_MS = 2_000
/** Lines read before the host's other work gets a turn. */
const LINES_AT_ONCE = 2_000

const SLUG = /^[\w.-]+\/[\w.-]+$/

export interface PublicTextDeps {
  projects(): Promise<LocalProject[]>
  run: Runner
  ordinary?(words: readonly string[]): Promise<Set<string>>
  /** Whether anybody may open this repository's page on github.com. False proves nothing: private, gone, or no answer. */
  openPage?(slug: string): Promise<boolean>
  now?(): number
}

interface Field {
  field: string
  text: string
}

/** What a call says, or why it is not one. Never a word of what it carried. */
export function readAsked(body: unknown): { target: string | null; fields: Field[] } | { error: string; status: 400 | 413 } {
  const { target, fields } = (body ?? {}) as { target?: unknown; fields?: unknown }
  if (target !== null && target !== undefined && !(typeof target === 'string' && SLUG.test(target))) return { error: 'target is the repository on github.com the text goes to, as owner/name, or null when it is not known.', status: 400 }
  const read = Array.isArray(fields) && fields.every((one) => typeof one?.field === 'string' && one.field.length <= FIELD_MOST && typeof one.text === 'string') ? (fields as Field[]) : null
  if (!read) return { error: `fields is a list of { field, text }, a field's name at most ${FIELD_MOST} characters.`, status: 400 }
  if (read.length > FIELDS_MOST || read.reduce((sum, { text }) => sum + text.length, 0) > TEXT_MOST) return { error: `At most ${FIELDS_MOST} fields and ${TEXT_MOST} characters at once; send the rest in another call.`, status: 413 }
  return { target: target ? (target as string).toLowerCase() : null, fields: read }
}

/** The page as anybody sees it: no login and no API, so neither a spent limit nor a signed-out `gh` is in its way. */
const openPageOnGitHub = (slug: string): Promise<boolean> =>
  fetch(`https://github.com/${slug}`, { method: 'HEAD', credentials: 'omit', signal: AbortSignal.timeout(PAGE_MS) }).then(({ ok }) => ok, () => false)

/**
 * Whether a repository is public, as GitHub says it: true, false, or null when it did not say. When `gh` does not
 * answer (slow, its limit spent), the public page is asked, then a "public" from before is taken, however old: that
 * name has been public. A "private" from before is not: the place a text goes may have been opened since.
 */
function visibilities(run: Runner, openPage: (slug: string) => Promise<boolean>, now: () => number) {
  const kept = new Map<string, { at: number; open: boolean }>()
  const asking = new Map<string, Promise<boolean | null>>()
  const look = async (slug: string): Promise<boolean | null> => {
    const before = kept.get(slug)
    if (before && now() - before.at < KEPT_MS) return before.open
    const ran = await untraced(() => run(['gh', 'api', `repos/${slug}`, '--jq', '.visibility'], { timeoutMs: LOOKUP_MS }))
    if (!ran.ok || !ran.out) {
      if (!(await untraced(() => openPage(slug)))) return before?.open || null
      kept.set(slug, { at: now(), open: true })
      return true
    }
    kept.set(slug, { at: now(), open: ran.out === 'public' })
    return ran.out === 'public'
  }
  /* A line names a repository twice over (`tarn` and `acme/tarn`): both wait for the one lookup. */
  return (slug: string): Promise<boolean | null> => {
    const asked = asking.get(slug) ?? look(slug).finally(() => asking.delete(slug))
    asking.set(slug, asked)
    return asked
  }
}

/** Every line that names something, with which of the names (by index) it names. */
async function linesNaming(fields: readonly Field[], finds: readonly ReturnType<typeof finder>[]) {
  const found: { field: string; line: number; names: number[] }[] = []
  let read = 0
  for (const { field, text } of fields) {
    for (const [at, line] of text.normalize('NFC').split(/\r\n|\r|\n/).entries()) {
      if (++read % LINES_AT_ONCE === 0) await Bun.sleep(0)
      const parts = spelledIn(line)
      const names = finds.flatMap((find, index) => (find(line, parts) ? [index] : []))
      if (names.length) found.push({ field, line: at + 1, names })
    }
  }
  return found
}

export function publicTextDesk(deps: PublicTextDeps): Desk {
  const isPublic = visibilities(deps.run, deps.openPage ?? openPageOnGitHub, deps.now ?? Date.now)
  const ordinary = deps.ordinary ?? ordinaryWords

  async function judge(target: string | null, fields: readonly Field[]): Promise<{ field: string; line: number }[]> {
    const others = (await deps.projects()).filter(({ repo }) => repo === null || repo !== target)
    const here = target?.split('/')[1]
    /* A name two projects share, capitals aside, is judged once for both: it is free when either is public. */
    const named = others.flatMap((project) => [...project.names, ...(project.repo ? [project.repo] : [])].map((name) => ({ name, project })))
    const names = [...new Set(named.map(({ name }) => name))].filter((name) => name.toLowerCase() !== here)
    const holders = (name: string) => named.filter((one) => one.name.toLowerCase() === name.toLowerCase()).map(({ project }) => project)
    const words = await ordinary(names.filter(capitalised))
    const found = await linesNaming(fields, names.map((name) => finder({ name, ordinary: words.has(name.toLowerCase()) })))
    if (!found.length) return []
    /* GitHub is asked only about the projects a text did name. */
    const free = new Set<number>()
    await Promise.all(
      [...new Set(found.flatMap((one) => one.names))].map(async (index) => {
        const open = await Promise.all(holders(names[index]!).map(({ repo }) => (repo ? isPublic(repo) : false)))
        if (open.includes(true)) free.add(index)
      }),
    )
    const left = found.filter((one) => one.names.some((index) => !free.has(index)))
    if (!left.length || (target && (await isPublic(target)) === false)) return []
    return left.map(({ field, line }) => ({ field, line }))
  }

  return routes(PUBLIC_TEXT_ROUTES, {
    judge: async (request) => {
      const asked = readAsked(await request.json().catch(() => null))
      if ('error' in asked) return json({ ok: false, error: asked.error }, asked.status)
      try {
        return json({ ok: true, named: await judge(asked.target, asked.fields) })
      } catch {
        /* Not why: an error here may quote a folder, and what a route throws is logged (`routeFailure.ts`). */
        return json({ ok: false, error: 'The text could not be checked.' }, 503)
      }
    },
  })
}
