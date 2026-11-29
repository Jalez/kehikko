import type { OfficialModule } from './official.ts'
import { scopeOfContainer, type ContainerScope } from '../shared/scope.ts'
import type { Presence } from './registry.ts'
import { relate, sentenceFor, standingOf } from './relations.ts'

/**
 * The module list, as something to look through: which shelf each module is
 * on, what a search finds, and which rows need a person.
 *
 * Pure, and apart from the component that draws it, so that the three
 * decisions here — where a module is filed, whether it matches, whether it is
 * in trouble — can be read and tested without a popover.
 */

/**
 * The shelf a tag is drawn under.
 *
 * The protocol's suggested tags are finer than a list of twenty modules needs:
 * `reading` and `writing` are one place a person looks, and so are `code`,
 * `review` and `tests`. A tag nobody here has heard of is its own shelf, under
 * its own word — the module said where it belongs, and the host draws that
 * rather than filing a stranger's category under "other".
 */
const SHELVES: Record<string, string> = {
  planning: 'Planning',
  reading: 'Reading and writing',
  writing: 'Reading and writing',
  code: 'Code',
  review: 'Code',
  tests: 'Code',
  agents: 'Agents',
}

/** The order the known shelves are drawn in. Unknown ones follow, by name; `OTHER` is last. */
const ORDER = ['Planning', 'Reading and writing', 'Code', 'Agents']

/** Where a module that gave no tags goes. */
export const OTHER = 'Other'

/** What is placed on the open kehikko, drawn first whatever it is tagged. */
export const HERE = 'On this kehikko'

/** What needs the person (`attention`), drawn before everything else, on this kehikko or not. */
export const NEEDS = 'Needs you'

/** The shelf for a module's tags. The FIRST tag decides; the rest only widen a search. */
export function shelfOf(tags: readonly string[]): string {
  const first = tags[0]
  if (!first) return OTHER
  /* `Object.hasOwn`, because a tag is a stranger's string and `constructor` is
     a key every object has. */
  if (Object.hasOwn(SHELVES, first)) return SHELVES[first]!
  const words = first.replace(/-/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

interface Line {
  id: string
  name: string
  /** What it is, in a sentence; empty when nobody has said. */
  summary: string
  tags: readonly string[]
  placed: boolean
  /**
   * What its content belongs to (protocol 2.29.0), from its manifest: the
   * default first. Absent for a module not installed, whose manifest has not
   * been read. Searched by name, so "this computer" or "part" finds it.
   */
  scope?: ContainerScope
}

/** A module registered on this machine. */
export interface Registered extends Line {
  kind: 'registered'
  presence: Presence
  /**
   * Whether it is on the official list. Null when the list could not be read —
   * a host older than the list — and then nothing is offered either way.
   */
  official: boolean | null
  /**
   * Set when this checkout is of another repository than the official list
   * names for its id: both names. Nothing is done about it — the module stays
   * where it was installed from — it is only said.
   */
  elsewhere?: { listed: string; from: string }
  /**
   * Set for one of the person's own modules ("My modules"): the repository it
   * was added from. Kehikot does not vouch for it, and the row says so.
   */
  mine?: { repo: string }
}

/** A module on the official list, or one of the person's own, that is not on this machine yet. */
export interface Available extends Line {
  kind: 'available'
  placed: false
  entry: OfficialModule
}

/** One line of the list. */
export type Row = Registered | Available

/**
 * Every line: what is registered, then what the official list has that this
 * machine does not.
 *
 * A registered module describes itself, and what it says — now, or the last
 * time it was awake — is what is shown. The list's own summary and tags fill
 * in only for one that has never answered here, which is exactly the module
 * somebody has just installed.
 */
export function rowsOf(
  presences: readonly Presence[],
  placed: ReadonlySet<string>,
  official: readonly OfficialModule[] | null = null,
  mine: readonly OfficialModule[] | null = null,
): Row[] {
  const listed = new Map((official ?? []).map((entry) => [entry.id, entry]))
  /* An id on both lists is the official module: the list vouches for it. */
  const ours = new Map((mine ?? []).filter((entry) => !listed.has(entry.id)).map((entry) => [entry.id, entry]))
  const here = new Set(presences.map((presence) => presence.id))
  const registered: Row[] = presences.map((presence) => {
    const own = ours.get(presence.id)
    const entry = listed.get(presence.id) ?? own
    const tags = presence.tags ?? presence.module?.tags ?? []
    return {
      kind: 'registered',
      id: presence.id,
      name: presence.name ?? entry?.name ?? presence.id,
      summary: presence.summary || presence.module?.summary || entry?.summary || '',
      tags: tags.length ? tags : (entry?.tags ?? []),
      placed: placed.has(presence.id),
      ...(presence.module ? { scope: scopeOfContainer(presence.module, null) } : {}),
      presence,
      official: official ? listed.has(presence.id) : null,
      ...(entry?.from ? { elsewhere: { listed: said(entry), from: entry.from } } : {}),
      ...(own ? { mine: { repo: said(own) } } : {}),
    }
  })
  const available: Row[] = [...(official ?? []), ...ours.values()]
    .filter((entry) => !entry.installed && !here.has(entry.id))
    .map((entry) => ({ kind: 'available', id: entry.id, name: entry.name, summary: entry.summary, tags: entry.tags, placed: false, entry }))
  return [...registered, ...available]
}

/** A repository as a person reads it: `owner/repo` on GitHub, `host/group/repo` anywhere else. */
const said = (entry: Pick<OfficialModule, 'repo' | 'host'>) => (!entry.host || entry.host === 'github.com' ? entry.repo : `${entry.host}/${entry.repo}`)

/**
 * Whether a row is what somebody typed.
 *
 * Every word has to be found, in the name, the summary, a tag, the shelf or the
 * id — so "code review" narrows rather than widens, and the shelf's own heading
 * finds what is under it.
 */
export function matches(row: Pick<Row, 'id' | 'name' | 'summary' | 'tags'> & { scope?: ContainerScope }, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const scopes = row.scope?.supported.map((one) => one.name) ?? []
  const text = [row.name, row.summary, row.id, shelfOf(row.tags), ...row.tags, ...scopes].join('\n').toLowerCase()
  return words.every((word) => text.includes(word))
}

export interface Section<R> {
  heading: string
  rows: R[]
}

/** Whether a row is a registered module that needs the person (`attention`). */
export const needsYou = (row: { kind?: Row['kind']; presence?: Presence }): boolean =>
  row.kind === 'registered' && row.presence !== undefined && attention(row.presence) !== null

/**
 * The list in the order it is drawn: what needs the person, then what is on
 * this kehikko, then one section per shelf. Each row appears once, and on a
 * shelf what is installed comes before what could be.
 */
export function arrange<R extends Pick<Row, 'id' | 'name' | 'summary' | 'tags' | 'placed' | 'scope'> & { kind?: Row['kind']; presence?: Presence }>(
  rows: readonly R[],
  query = '',
): Section<R>[] {
  const byHeading = new Map<string, R[]>()
  for (const row of rows) {
    if (!matches(row, query)) continue
    const heading = needsYou(row) ? NEEDS : row.placed ? HERE : shelfOf(row.tags)
    const held = byHeading.get(heading)
    if (held) held.push(row)
    else byHeading.set(heading, [row])
  }
  const rank = (heading: string): number => {
    if (heading === NEEDS) return -2
    if (heading === HERE) return -1
    if (heading === OTHER) return ORDER.length + 1
    const known = ORDER.indexOf(heading)
    return known >= 0 ? known : ORDER.length
  }
  return [...byHeading.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([heading, held]) => ({
      heading,
      rows: held.sort((a, b) => Number(a.kind === 'available') - Number(b.kind === 'available') || a.name.localeCompare(b.name)),
    }))
}

/**
 * The module's version as its row's details give it: what it calls itself,
 * the commit its server started on, and the protocol package it is built
 * with. Null when the module is not answering, so nothing is known.
 */
export function builtFrom(presence: Presence): { version: string; protocol: string | null } | null {
  const module = presence.module
  if (!module) return null
  const commit = module.build?.commit ? ` (${module.build.commit.slice(0, 7)})` : ''
  return { version: `${module.version}${commit}`, protocol: module.build?.protocol ?? null }
}

/**
 * What a person has to do about a module, or null when there is nothing.
 *
 * Not running is NOT something to do. Modules sleep when nothing needs them and
 * are started when a kehikko that has them is opened, so a registered program
 * that is not answering is the ordinary state of most of the list. The dot
 * says so; a sentence on every row said it so often that the one row with a
 * real fault did not stand out.
 *
 * Three things are trouble: a module this host cannot speak to, a module whose
 * manifest this host refuses (`refused` — since protocol 1.0.0 that is also one
 * that does not say how it relates to the parts of an epic; before, that was a
 * quiet warning under a working row), and an address where something answers
 * that is not the module registered there. Each sentence ends with the next
 * step.
 */
export function attention(presence: Presence): string | null {
  if (presence.condition === 'ready') return null
  if (presence.condition === 'incompatible') {
    /* The protocol says which side is behind, in its own words (`fitSaid`):
       "Monitor needs a newer Kehikot. It uses the call log, added in protocol
       2.20." The same sentence the container shows in place of the page. */
    if (presence.fit) return `${presence.fit.title}. ${presence.fit.line}`
    const newer = presence.protocols && presence.protocols.module !== null && presence.protocols.module > presence.protocols.host
    return `${presence.line} ${newer ? 'Update Kehikot to use it.' : 'Update the module to use it.'}`
  }
  /* The module answered and its manifest was refused (`discover.ts`): starting
     it again serves the same manifest, so say what does change it. Before the
     lifecycle check on purpose — a module the host just started and then
     refused must not sit there saying only "starting". */
  if (presence.refused) return `${presence.line} Update the module to use it.`
  /* What is wrong is a file, and the sentence names it (`remedy` in `discover.ts`). */
  if (presence.remedy) return presence.line
  if (presence.lifecycle || !presence.reached) return null
  return `${presence.line} Check what is running at ${presence.at}, then start the module again.`
}

/**
 * What the bar's module-list button says, and whether it carries its "!".
 *
 * The count of modules that need the person (`attention`) is on the button
 * that opens the list where they are, not in a sentence elsewhere on the
 * strip: a "!" in the warning colour, and the label says how many and which,
 * by the names the modules registered — "Kehikko modules — 1 needs you:
 * <name>". Nothing needing the person: the plain label and no mark.
 */
export const MODULES_LABEL = 'Kehikko modules'
const NAMES_SHOWN = 3

export function modulesButton(presences: readonly Presence[]): { needing: number; label: string } {
  const names = presences.filter((presence) => attention(presence) !== null).map((presence) => presence.name ?? presence.id)
  if (!names.length) return { needing: 0, label: MODULES_LABEL }
  const shown = names.slice(0, NAMES_SHOWN).join(', ')
  const more = names.length > NAMES_SHOWN ? ` and ${names.length - NAMES_SHOWN} more` : ''
  return { needing: names.length, label: `${MODULES_LABEL} — ${names.length} ${names.length === 1 ? 'needs' : 'need'} you: ${shown}${more}` }
}

/**
 * What the "Deprecated" badge says on hover: "Replaced by <successor>." when the official list names
 * the module that took its place, else the list's own words. Null for a module the list did not retire.
 * Every word is the list's — the host names no module.
 */
export function deprecatedSaid(presence: Pick<Presence, 'retired'>): string | null {
  const retired = presence.retired
  if (!retired) return null
  return retired.successor ? `Replaced by ${retired.successor.name}.` : retired.says
}

/** Bytes in words, as the summary says them. */
export function bytesSaid(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`
  if (bytes >= 1024 ** 2) return `${Math.round(bytes / 1024 ** 2)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} kB`
}

/**
 * What Uninstall asks before it acts, in one sentence that says what happens: it is stopped, and
 * everything Kehikot put on this computer for it goes (its copy, logs, registration, what it put in
 * the agent). A checkout the person registered is never deleted: "Your folder <dir> is kept." What it
 * saved in projects stays unless the checkbox says otherwise (`projectsBoxSaid`). Its containers stay,
 * saying it was removed.
 */
export function uninstallSaid(ask: { name: string; own?: string | undefined; bytes?: number }): string {
  const space = ask.bytes && ask.bytes > 0 ? ` (${bytesSaid(ask.bytes)})` : ''
  return [
    `Uninstall ${ask.name} from this computer?`,
    `It is stopped, and everything Kehikot put here for it is removed${space}: its copy, logs and registration, and what it put in your agent.`,
    ask.own ? `Your folder ${ask.own} is kept.` : null,
    'Its containers stay and say it was removed.',
  ]
    .filter(Boolean)
    .join(' ')
}

/** The checkbox for a module's saved data in projects, or null when it has none. */
export function projectsBoxSaid(projects: readonly { name: string; bytes: number }[]): { label: string; list: string } | null {
  if (!projects.length) return null
  return {
    label: `Also remove its saved data in ${projects.length === 1 ? '1 project' : `${projects.length} projects`}`,
    list: projects.map((one) => `${one.name} (${bytesSaid(one.bytes)})`).join(', '),
  }
}

/** How long a row's one sentence may run before it is clipped. */
export const SENTENCE_MAX = 120

/**
 * The one sentence a row says when it is opened: the summary up to its first full stop, clipped at
 * `SENTENCE_MAX` with an ellipsis. The rest is in the "What <name> is" dialog.
 */
export function firstSentence(text: string | null | undefined): string {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim()
  if (!flat) return ''
  const end = /[.!?](?=\s|$)/.exec(flat)
  const sentence = end ? flat.slice(0, end.index + 1) : flat
  if (sentence.length <= SENTENCE_MAX) return sentence
  const cut = sentence.slice(0, SENTENCE_MAX)
  const word = cut.lastIndexOf(' ')
  return `${(word > SENTENCE_MAX / 2 ? cut.slice(0, word) : cut).replace(/[\s,;:]+$/, '')}…`
}

/**
 * What a module works with, a line each, for its "What <name> is" dialog: each relationship as a
 * sentence (what it follows, what it narrows to, what it sends), then whom it consumes from and whom
 * it provides to. The names are the registry's; the host's words are fixed. Empty for a module that
 * touches nothing, and then the dialog has no such part.
 */
export function worksWithSaid(
  lines: readonly string[],
  standing: { consumes: readonly { name: string }[]; providesTo: readonly { name: string }[] },
): string[] {
  return [
    ...lines,
    ...(standing.consumes.length ? [`Consumes: ${standing.consumes.map((one) => one.name).join(', ')}`] : []),
    ...(standing.providesTo.length ? [`Provides to: ${standing.providesTo.map((one) => one.name).join(', ')}`] : []),
  ]
}

/** The kehikkos as `worksWithOf` needs them: an id, a name and what is placed on each. */
interface Kehikko {
  id: string | number
  name: string
  placements: readonly { i: string }[]
}

/**
 * What one module works with, from what every registered module declared and where each is placed
 * now (`relate` in `relations.ts`): the lines of the "What <name> is" dialog's "Works with" part.
 */
export function worksWithOf(id: string, presences: readonly Presence[], kehikkos: readonly Kehikko[], open: Kehikko | null): string[] {
  const presence = presences.find((one) => one.id === id)
  if (!presence) return []
  const onCanvas = new Set((open?.placements ?? []).map((one) => one.i))
  const elsewhere = new Map<string, string[]>()
  for (const kehikko of kehikkos) {
    if (open && kehikko.id === open.id) continue
    for (const placement of kehikko.placements) elsewhere.set(placement.i, [...(elsewhere.get(placement.i) ?? []), kehikko.name])
  }
  const relationships = relate(presences, { onCanvas, elsewhere }).get(id) ?? []
  const name = presence.name ?? id
  return worksWithSaid(
    relationships.map((one) => sentenceFor(name, one)),
    standingOf(presence, relationships),
  )
}
