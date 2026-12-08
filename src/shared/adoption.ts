import { confidentMatch, sameConversationPlace, type ConversationCandidate, type ConversationPlace } from 'kehikot-module-protocol'

/**
 * Adopting a tracker item no space names (protocol 2.88.0): the rules, pure, for the server
 * (`server/agents/adoption.ts`, which reads and writes). Adopting itself is the `/kehikko-adopt` skill's,
 * in any agent conversation.
 *
 * ## Suggested, never adopted
 *
 * The host suggests an epic when it can tell — the item's branch meets a change an epic names, or its
 * repository is the one an epic's other refs (or its own `repo`) are in — and says why. `sure` only
 * when exactly one epic matches at the strongest kind of match found: then a page may offer it as
 * one press. Nothing here adopts.
 *
 * ## Brought along by itself, only when sure
 *
 * After an item is adopted, every conversation that confidently worked on the item (`confidentMatch`:
 * created it, pushed its branch, worked on that branch) and is filed under NO place is brought to the
 * epic by the agent module that runs it (`toBring`). A weak match is never brought; one filed under
 * another place is never moved and is said instead.
 */

/**
 * What the Inbox says under its items no space holds, and what `inbox.adoptWith` answers: adopting is the
 * skill's, typed in any agent conversation. The skill's name is the one every agent module offers it by.
 */
export const ADOPT_SKILL = 'kehikko-adopt'
export const ADOPT_BY_SKILL = `To adopt these, type /${ADOPT_SKILL} in any agent conversation: it goes through them and asks you where it is unsure.`

/** What is known of the item being adopted. */
export interface AdoptingItem {
  ref: string
  host: string
  repo: string
  branch?: string
}

/** One epic, as far as a suggestion reads it: its refs, and the repository its own file names. */
export interface EpicForAdoption {
  epic: string
  title: string
  refs: readonly string[]
  /** `repo` in the epic's own file, when it names one (owner/name or a group path). */
  repo?: string
}

/** A row of the project's tracker reading, as far as a suggestion reads it. */
export interface RowForAdoption {
  ref: string
  host: string
  repo: string
  headBranch?: string
  baseBranch?: string
}

export interface Suggestion {
  epic: string
  parts: string[]
  why: string
  sure: boolean
}

const lower = (text: string | undefined) => (text ?? '').toLowerCase()

/**
 * The epic to suggest for an item, or null when none can be told. Branch first (a change an epic names
 * comes from, or goes into, the item's branch), then the repository (an epic's ref read in the same
 * repository, or the repository its file names).
 */
export function suggestEpic(item: AdoptingItem, epics: readonly EpicForAdoption[], rows: readonly RowForAdoption[]): Suggestion | null {
  const byRef = new Map<string, RowForAdoption>()
  for (const row of rows) if (!byRef.has(row.ref)) byRef.set(row.ref, row)
  const sameRepo = (row: RowForAdoption) => lower(row.host) === lower(item.host) && lower(row.repo) === lower(item.repo)
  const branchMatches: { epic: EpicForAdoption; why: string }[] = []
  const repoMatches: { epic: EpicForAdoption; why: string }[] = []
  for (const epic of epics) {
    const theirs = epic.refs.filter((ref) => ref !== item.ref).flatMap((ref) => {
      const row = byRef.get(ref)
      return row ? [row] : []
    })
    const branchy = item.branch
      ? theirs.find((row) => sameRepo(row) && (row.headBranch === item.branch || row.baseBranch === item.branch))
      : undefined
    if (branchy) {
      branchMatches.push({ epic, why: `its branch ${item.branch} meets ${branchy.ref}, which ${epic.title} names` })
      continue
    }
    if (theirs.some(sameRepo)) repoMatches.push({ epic, why: `${epic.title} names other changes in ${item.repo}` })
    else if (epic.repo && lower(epic.repo) === lower(item.repo)) repoMatches.push({ epic, why: `${epic.title} is about ${item.repo}` })
  }
  const pick = branchMatches.length ? branchMatches : repoMatches
  const first = pick[0]
  if (!first) return null
  return { epic: first.epic.epic, parts: [], why: first.why, sure: pick.length === 1 }
}

/** The conversations adopting brings along by itself: confident, and filed under no place. */
export function toBring<T extends Pick<ConversationCandidate, 'match' | 'place'>>(candidates: readonly T[]): T[] {
  return candidates.filter((one) => confidentMatch(one.match) && one.place === null)
}

/** Whether a candidate is filed under a place other than `to`: never moved, said instead. */
export const elsewhere = (one: Pick<ConversationCandidate, 'place'>, to: ConversationPlace): boolean =>
  one.place !== null && !sameConversationPlace(one.place, to)

/** What became of one conversation when an item was adopted. */
export interface BroughtOne {
  program: string
  outcome: 'brought' | 'elsewhere' | 'failed'
}

/**
 * The item's line after it was adopted: "Added to Auth · its <program> conversation came along",
 * "Added to Auth › Login · 2 <program> conversations came along", "… · one of its conversations is
 * filed elsewhere and stayed there".
 */
export function adoptedSaid(epicTitle: string, partNames: readonly string[], brought: readonly BroughtOne[]): string {
  const where = partNames.length ? `${epicTitle} › ${partNames.join(', ')}` : epicTitle
  const out = [`Added to ${where}`]
  const came = brought.filter((one) => one.outcome === 'brought')
  if (came.length) {
    const programs = [...new Set(came.map((one) => one.program))]
    const program = programs.length === 1 ? `${programs[0]} ` : ''
    out.push(came.length === 1 ? `its ${program}conversation came along` : `${came.length} ${program}conversations came along`)
  }
  const stayed = brought.filter((one) => one.outcome === 'elsewhere').length
  if (stayed) out.push(stayed === 1 ? 'one of its conversations is filed elsewhere and stayed there' : `${stayed} of its conversations are filed elsewhere and stayed there`)
  const failed = brought.filter((one) => one.outcome === 'failed').length
  if (failed) out.push(failed === 1 ? 'one conversation could not be brought' : `${failed} conversations could not be brought`)
  return out.join(' · ')
}

/** "Not tracked: !4721", the item's line after "Don't track this". */
export const untrackedSaid = (ref: string): string => `Not tracked: ${ref}. Kehikot tells you nothing more about it here.`

/** A candidate's place in words, for the page. */
export function placeSaid(place: ConversationPlace | null, epicTitle: (slug: string) => string | null): string | null {
  if (!place) return null
  const epic = place.epic ? (epicTitle(place.epic) ?? place.epic) : 'no epic'
  return place.parts.length ? `${epic} › ${place.parts.join(', ')}` : epic
}

/* ---- which agent does the task ---- */

/**
 * Which agent starts a conversation the host is asked to start (`agent.tasks`; a module's service
 * call, `server/agents/serviceCalls.ts`), on the kehikko the person is on: its PRIMARY agent (Kehikko settings; the only agent module there is
 * implicitly primary), when it provides `agent.tasks`. Otherwise the one agent module there that
 * does, when only one does. With two or more and none primary, the person is asked (`choose`, with the
 * cubes of the primary dialog), and their choice becomes the kehikko's primary agent. None: the picker
 * alone.
 *
 * `onKehikko`: the agent modules placed there, in order. `providers`: the modules providing
 * `agent.tasks` now. `primary`: the chosen primary, as kept (null when none).
 */
export interface TaskAgentPick {
  agent: string | null
  choose: string[]
}

export function taskAgentFor(onKehikko: readonly string[], providers: readonly string[], primary: string | null): TaskAgentPick {
  const able = onKehikko.filter((one) => providers.includes(one))
  const shown = onKehikko.length === 1 ? onKehikko[0]! : primary !== null && onKehikko.includes(primary) ? primary : null
  if (shown !== null && able.includes(shown)) return { agent: shown, choose: [] }
  if (able.length === 1) return { agent: able[0]!, choose: [] }
  if (able.length > 1) return { agent: null, choose: able }
  return { agent: null, choose: [] }
}

/** What the person is told above the cubes when a start has to ask which agent (`AgentPick.tsx`). */
export const TASK_AGENT_SAID = {
  lede: 'More than one agent on this kehikko can, and none of them is its primary agent.',
  becomes:
    'Making it the primary agent means you are not asked again here, and that it also gets the kehikko’s shared news, such as tracker news about the space. You can change it in Kehikko settings.',
  primary: 'Make it this kehikko’s primary agent',
  /** None of them is on the kehikko: it has no primary to choose. */
  elsewhere: 'No agent is on this kehikko. These are installed, and can still do it.',
} as const

/** One tracker item no space holds, as `read_unadopted` lists it. */
export interface Unadopted {
  id: string
  ref: string
  title: string
  url: string
  repo: string
  host: string
  branch?: string
  author?: string
  /** The space the host would suggest, and why; null when it cannot tell. */
  suggested: Suggestion | null
}
