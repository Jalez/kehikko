import { z } from 'zod'

import { readsOf, readsSaid, readsSchema } from './trackerReads.ts'
import { PROJECT_TRACKERS_AT } from './settingsPlaces.ts'

/**
 * A project's tracker sources as a person is told about them, in one place.
 *
 * The panel in the bar and the MCP tool both say what a source is for and what
 * it is doing, and they must say it in the same words — so the words are here,
 * with no React and no server in them, and both import them.
 */

export const trackerNames = ['github', 'gitlab'] as const

/**
 * A source that is an owner's every repository (`owner/*`), or every one whose name starts with a
 * prefix (`owner/prefix*`): the owner and the prefix. Null for one repository.
 */
export function ownerWide(repo: string): { owner: string; prefix: string } | null {
  const m = /^([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)\/([A-Za-z0-9_.-]*)\*$/.exec(repo)
  return m ? { owner: m[1]!, prefix: m[2]! } : null
}
export const isOwnerWide = (repo: string): boolean => ownerWide(repo) !== null

/** What an owner-wide source costs to read, for Settings and an agent. */
export const OWNER_WIDE_COST =
  'Read all together: one request to see whether anything changed, and one more when something did, instead of asking each repository. Once a day everything open is read again, a request per fifty items.'
/** What a source of a whole owner is told beside it: the cheaper spelling. */
export const OWNER_WIDE_STEER =
  'Name a prefix (owner/prefix*) when only some of its repositories matter: only those are read, which costs less and keeps within the 1000 items a search gives.'

/** What an owner-wide source costs, and for a whole owner the steer to a prefix. */
export const ownerWideSaid = (repo: string): string => (ownerWide(repo)?.prefix ? OWNER_WIDE_COST : `${OWNER_WIDE_COST} ${OWNER_WIDE_STEER}`)

export const listedSourceSchema = z.object({
  tracker: z.enum(trackerNames),
  host: z.string(),
  repo: z.string(),
  default: z.boolean(),
  listed: z.boolean(),
  origin: z.enum(['remote', 'file']),
  remote: z.string().nullable(),
  off: z.boolean(),
  at: z.string().nullable(),
  error: z.string().nullable(),
  issues: z.number().nullable(),
  changes: z.number().nullable(),
  /** The boards the last read saw this source's items on, with their columns in board order. */
  boards: z.array(z.object({ board: z.string(), columns: z.array(z.string()) })).optional(),
  /** What its listing reads, as the file says it (Jalez/kehikko#318); absent or null: everything, whole. */
  reads: readsSchema.nullable().optional(),
  /** On an owner-wide source: whether its forks are read too. */
  forks: z.boolean().optional(),
  /** What its last whole listing could not hold, in a sentence (GitHub's search stops at 1000). */
  note: z.string().nullable().optional(),
})
export type ListedSource = z.infer<typeof listedSourceSchema>

/**
 * When the host reads a project's trackers: on its schedule (`every` minutes while somebody is
 * looking, and on the person's Refresh all), only when the person presses Refresh all, or never.
 * Whatever the mode, a module is answered from what was last read, and nothing it asks starts a read,
 * except the one item somebody has open, or whose text an agent asks, read then unless the mode is off
 * (`Trackers.#look`).
 */
export const TRACKER_MODES = ['schedule', 'manual', 'off'] as const
export type TrackerMode = (typeof TRACKER_MODES)[number]

/** The mode a project's file says: its `reading`, else the schedule, which `every: 0` turns into reading only on a press. */
export function trackerModeOf(config: { reading?: TrackerMode | undefined; every: number }): TrackerMode {
  const mode = config.reading ?? 'schedule'
  return mode === 'schedule' && config.every <= 0 ? 'manual' : mode
}

/** The mode in words, after "The host …", for Settings and an agent. */
export function trackerModeSaid(mode: TrackerMode, every: number): string {
  if (mode === 'off') return 'does not read the trackers at all; modules are shown what it last read'
  if (mode === 'manual') return 'reads only when you press Refresh all, or when you open, or an agent asks the text of, an item of these sources it has not read yet'
  return `reads every ${every} minutes while somebody is looking, when you press Refresh all, an item you open, or an agent asks the text of among these sources, that needs it, and the few items an agent asks to refresh`
}

/** Why a read was not made, in the sentence a module, an agent or the person is told. */
export const MODE_REFUSED: Readonly<Record<TrackerMode, string>> = {
  schedule: 'Tracker reading is on a schedule for this project: only its next scheduled read or a press of Refresh all reads it whole (an agent may refresh the refs it names). What was last read is shown.',
  manual: 'Tracker reading is set to manual for this project: only a press of Refresh all reads it. What was last read is shown.',
  off: `Tracker reading is off for this project, so nothing is read. What was last read is shown. Turn it on in ${PROJECT_TRACKERS_AT}.`,
}

/** Why a project with no remote and no source added is not read, and where one is added. */
export const NO_SOURCE_SAID = `This project has no GitHub or GitLab remote and has no source added, so there is nothing to read. Add one in ${PROJECT_TRACKERS_AT}.`

export const trackerListingSchema = z.object({
  sources: z.array(listedSourceSchema),
  /** Whether the project's git remotes are read at all. */
  remotes: z.boolean(),
  /** Minutes between scheduled reads; 0 is off. */
  every: z.number(),
  /** When the host reads (`TRACKER_MODES`). Absent from an older host: worked out from `every`. */
  mode: z.enum(TRACKER_MODES).optional(),
  /** The file would not read: where, and why. Nothing else in the listing is then the file's. */
  broken: z.object({ file: z.string(), why: z.string() }).nullable(),
  /**
   * Why the boards could not be read, said once for the whole panel — today
   * only GitHub without `read:project`. Null or absent when nothing stops them.
   */
  boardsNote: z.string().nullable().optional(),
  /**
   * Why the person's roles on issues and changes are not whole, said once —
   * who they are could not be read (`gh api user`), or a tracker would not say
   * who reviews (an older GitLab). Null or absent when nothing stops them.
   */
  peopleNote: z.string().nullable().optional(),
})
export type TrackerListing = z.infer<typeof trackerListingSchema>

/**
 * What a source's read says when its tracker took longer than it was given
 * (Jalez/kehikko#317): that it timed out, after how long, and what to do. The
 * next read waits longer and asks for less at a time (`server/trackers/pace.ts`).
 */
export function timedOutSaid(host: string, seconds: number): string {
  return `Reading ${host} timed out after ${seconds} s. Try again: the next read waits longer and asks for less at a time.`
}

/** Whether a sentence holds `timedOutSaid`'s: the panel then offers "Try again". */
export function isTimedOutSaid(text: string | null | undefined): boolean {
  return typeof text === 'string' && /(^|\s)Reading \S+ timed out after \d+ s\. Try again/.test(text)
}

/** The schedule's choices, in minutes. */
export const EVERY_CHOICES = [0, 5, 15, 30, 60] as const

/** What the whole thing is for, said once at the top of Project settings › Trackers and in the tool's answer. */
export const TRACKERS_ARE_FOR =
  'Where references like gh#41 or !7 are looked up. Every module that shows issues or changes reads from here.'

/** A source as a person writes it: the repository, with its host when it is not the usual one. */
export function sourceName(s: Pick<ListedSource, 'host' | 'repo'>): string {
  return s.host === 'github.com' || s.host === 'gitlab.com' ? s.repo : `${s.host}/${s.repo}`
}

/** The short spellings a default source answers to. */
export function defaultFor(tracker: ListedSource['tracker']): string {
  return tracker === 'github' ? 'gh#12' : '#12 and !7'
}

/** What a source is for, in words, in the order a person needs them. */
export function rolesOf(s: ListedSource): string[] {
  if (s.off) {
    return [s.origin === 'remote' ? `turned off — this project's git remote ${s.remote ?? ''} names it`.replace('  ', ' ') : 'turned off']
  }
  const out: string[] = []
  out.push(s.origin === 'remote' ? `from this project's git remote ${s.remote ?? ''}`.trim() : 'added by you')
  if (s.default) out.push(`the default for ${defaultFor(s.tracker)}`)
  const wide = ownerWide(s.repo)
  if (wide) {
    out.push(`every repository of ${wide.owner}${wide.prefix ? ` named ${wide.prefix}…` : ''} your login can read, without archived ones${s.forks ? '' : ' and forks'}`)
  }
  out.push(s.listed ? 'recent issues and changes are listed' : 'read only for the refs that name it')
  return out
}

/** How long ago, in the words a strip has room for. */
export function ago(then: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - then) / 1000))
  if (seconds < 45) return 'just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 36) return `${hours} h ago`
  return `${Math.round(hours / 24)} d ago`
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What it last read: "12 issues, 3 changes, 4 min ago", or why it could not. */
export function readSaid(s: ListedSource, now: number): string {
  if (s.off) return ''
  if (!s.at) return 'not read yet'
  const counts =
    s.issues === null && s.changes === null
      ? ''
      : `${plural(s.issues ?? 0, 'issue', 'issues')}, ${plural(s.changes ?? 0, 'change', 'changes')}, `
  return `${counts}${ago(Date.parse(s.at), now)}`
}

/** The same, as the bar's Trackers menu says it on one line: "41 issues · 296 changes · just now". */
export function statusSaid(s: ListedSource, now: number): string {
  if (s.off) return 'turned off'
  if (!s.at) return 'not read yet'
  const counts = s.issues === null && s.changes === null ? [] : [plural(s.issues ?? 0, 'issue', 'issues'), plural(s.changes ?? 0, 'change', 'changes')]
  return [...counts, ago(Date.parse(s.at), now)].join(' · ')
}

/** One board as a line: its title and its columns, left to right. */
export function boardSaid(b: { board: string; columns: readonly string[] }): string {
  return b.columns.length ? `${b.board}: ${b.columns.join(' → ')}` : b.board
}

/** The whole listing as sentences, for an agent. */
export function listingText(listing: TrackerListing, now: number): string {
  const lines = listing.sources.map(
    (s) =>
      `- ${s.tracker} ${sourceName(s)}: ${rolesOf(s).join('; ')}.`
      + (s.off ? '' : ` ${s.error ? `Last read failed — ${s.error}` : `Last read: ${readSaid(s, now)}.`}`)
      + (!s.off && s.listed ? ` Its listing reads ${readsSaid(readsOf(s.reads ?? {}), s.tracker)}.` : '')
      + (!s.off && isOwnerWide(s.repo) ? ` ${ownerWideSaid(s.repo)}` : '')
      + (!s.off && s.note ? ` ${s.note}` : '')
      + (!s.off && s.boards?.length ? ` Boards — ${s.boards.map(boardSaid).join('; ')}.` : ''),
  )
  const schedule = trackerModeSaid(listing.mode ?? trackerModeOf({ every: listing.every }), listing.every)
  return [
    TRACKERS_ARE_FOR,
    listing.sources.length ? lines.join('\n') : 'No sources: this project has no GitHub or GitLab remote and nobody has added one.',
    ...(listing.boardsNote ? [listing.boardsNote] : []),
    ...(listing.peopleNote ? [listing.peopleNote] : []),
    `The project's git remotes are ${listing.remotes ? 'read' : 'not read'}, and the host ${schedule}.`,
  ].join('\n')
}

const entryKeys = { tracker: z.enum(trackerNames), host: z.string().max(253), repo: z.string().max(400) }

/** What the page may ask of `POST /host/trackers`. One thing at a time. */
export const trackerEditSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('check'), input: z.string().max(600), tracker: z.enum(trackerNames).optional(), host: z.string().max(253).optional() }),
  z.object({
    kind: z.literal('add'),
    input: z.string().max(600),
    tracker: z.enum(trackerNames).optional(),
    host: z.string().max(253).optional(),
    default: z.boolean().optional(),
    list: z.boolean().optional(),
    /** For an owner-wide source: forks too. */
    forks: z.boolean().optional(),
  }),
  z.object({ kind: z.literal('remove'), ...entryKeys }),
  z.object({
    kind: z.literal('set'),
    ...entryKeys,
    default: z.boolean().optional(),
    list: z.boolean().optional(),
    off: z.boolean().optional(),
    /** On an owner-wide source: read its forks too. */
    forks: z.boolean().optional(),
    /** What its listing reads (Jalez/kehikko#318); null puts it back to everything, whole. */
    reads: readsSchema.nullable().optional(),
  }),
  z.object({ kind: z.literal('schedule'), every: z.number().int().min(0).max(1440) }),
  z.object({ kind: z.literal('mode'), mode: z.enum(TRACKER_MODES) }),
  z.object({ kind: z.literal('remotes'), on: z.boolean() }),
  /** The file will not read: set it aside as `.broken` and start fresh. */
  z.object({ kind: z.literal('fresh') }),
])
export type TrackerEdit = z.infer<typeof trackerEditSchema>

/** The answer to an edit. */
export const trackerEditedSchema = z.object({
  outcome: z.enum(['changed', 'unchanged', 'declined', 'read', 'failed']),
  why: z.string(),
  said: z.string(),
  needs: z.literal('tracker').nullable().optional(),
  issues: z.number().optional(),
  changes: z.number().optional(),
  listing: trackerListingSchema.optional(),
})
export type TrackerEdited = z.infer<typeof trackerEditedSchema>
