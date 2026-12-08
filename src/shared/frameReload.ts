/**
 * An agent reloading one module's page (`reload_container`): every rule, shared by the server, which
 * judges first, and the page that has the frame, which judges again at the moment of doing.
 *
 * ## What a reload is
 *
 * A new document in the module's frame. A module has ONE page per window, shared by the kehikot that
 * hold it there (`Frames.tsx`), so "reload a container" is "reload that module's page in the window
 * showing that kehikko", and the answer says so. The module's server, its pages in other windows and
 * every other module are not touched.
 *
 * ## What it must never end
 *
 * The person's words, and what runs. The page is another origin, so the host cannot read either, and
 * no module says yet what its page holds or what a reload of it ends. So the rule is: what is not
 * known is refused, with what the person can press instead ("Reload page").
 *
 *  - **Text.** Known to be none only when the person has not been in the page since its document
 *    loaded, or when the document never answered the host (it is then under the host's cover). A page
 *    that has been used is refused, whatever it would say: nothing here can ask it.
 *  - **Work.** Refused when the module says it holds live sessions (`holds`: a reload ends a shell
 *    whose life is its page's connection, and the word does not say which modules those are), when its
 *    server runs programs of its own right now (a shell is one, declared or not), when that cannot be
 *    told, when the Inbox has something of its as working, and when a run in its header is busy.
 *
 * Nothing is asked of the person here: there is no ask yet, so "cannot tell" is a refusal.
 */

/* ------------------------------------------------------------------ *
 * The reason, and who
 * ------------------------------------------------------------------ */

export const REASON_LEAST = 8
export const REASON_MOST = 200

/** An agent's reason, as one line of text the person is shown, or null for what is not one. */
export function reasonIn(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > REASON_MOST * 4) return null
  const line = value.replace(/[\s\p{Cc}]+/gu, ' ').trim()
  return line.length >= REASON_LEAST && line.length <= REASON_MOST ? line : null
}

/** Who a reload is signed as: the module the conversation runs in and its place, or "an agent". */
export const byOf = (module: string | null, place: string | null): string => (module === null ? 'an agent' : place ? `${module} (${place})` : module)

/**
 * A mark on a container an agent reloaded, or whose module an agent restarted (`did`, with the
 * record's `id`, which the person's press on the mark is told back with): who, and why.
 */
export interface ReloadMark {
  by: string
  reason: string
  did?: 'restarted'
  id?: number
}

/** What the mark says, as its tooltip and to a screen reader. The reason is an agent's text, so it is quoted. */
export const markSaid = (mark: ReloadMark): string => `${mark.did ?? 'reloaded'} by ${mark.by}: “${mark.reason}”`

/* ------------------------------------------------------------------ *
 * The person's rule
 * ------------------------------------------------------------------ */

/** What the person lets agents do with a module, on this computer. */
export type AgentRule = 'never' | 'ask' | 'yes'

/** Reloading its page is allowed unless the person says never; restarting it asks the person (`agentRestart.ts`). */
export const RULE_DEFAULTS: { readonly reload: AgentRule; readonly restart: AgentRule } = { reload: 'yes', restart: 'ask' }

/** The setting's words. */
export const MAY_RELOAD = 'Agents may reload its page'
export const mayReloadSaid = (name: string): string =>
  `When ${name} looks stuck. Never while you have used the page since it loaded, or while it runs something. For this computer.`

/* ------------------------------------------------------------------ *
 * The page's half
 * ------------------------------------------------------------------ */

/** What the page knows of a module's frame, at this moment. */
export interface FrameFacts {
  /** It has a document in this window. */
  framed: boolean
  /** The person's keyboard is in it. */
  focused: boolean
  /** The person has been in it since its document loaded, or something was handed into it. */
  used: boolean
  /** Its document has answered the host. */
  greeted: boolean
  /** It is shown large or full screen. */
  large: boolean
  /** A run in its header is busy. */
  running: boolean
}

const FACTS = ['framed', 'focused', 'used', 'greeted', 'large', 'running'] as const

/** Facts off a page's answer, or null for anything that is not all of them. */
export function frameFactsIn(value: unknown): FrameFacts | null {
  if (typeof value !== 'object' || value === null) return null
  const said = value as Record<string, unknown>
  if (!FACTS.every((key) => typeof said[key] === 'boolean')) return null
  return Object.fromEntries(FACTS.map((key) => [key, said[key]])) as unknown as FrameFacts
}

export const NOTHING_RELOADED = 'Nothing was reloaded.'
const press = (name: string) => `Ask the person to press Reload page in ${name}’s Container menu.`

/** Why a frame that stands like this is not reloaded for an agent, or null when a reload loses nothing. */
export function frameRefusal(name: string, facts: FrameFacts): string | null {
  if (!facts.framed) return `${name} has no page loaded in that window, so there is nothing to reload.`
  if (facts.large) return `The person has ${name} shown large or full screen. ${press(name)}`
  if (facts.focused) return `The person is in ${name} and may be typing. ${press(name)}`
  if (facts.running) return `${name} is running something, and Kehikot cannot tell whether a reload would end it. ${press(name)}`
  if (facts.used && facts.greeted) return `The person has used ${name}’s page since it loaded, and Kehikot cannot tell whether it holds text they have not saved. ${press(name)}`
  return null
}

/* ------------------------------------------------------------------ *
 * The server's half
 * ------------------------------------------------------------------ */

/** What the host knows of a module and of the conversation asking, before any page is asked. */
export interface ReloadFacts {
  name: string
  /** The conversation's own module, as far as it can be told: its place token's, or its process's. */
  own: boolean
  /** Neither its token nor its process could be told. */
  unknownCaller: boolean
  /** The module runs agent sessions. */
  runsAgents: boolean
  rule: AgentRule
  /** The container shows a pinned version. */
  pinned: boolean
  /** Its server answers. */
  answers: boolean
  /** An update, a start or a restart of it is in hand. */
  busy: boolean
  /** An app restart is held or going. */
  restarting: boolean
  /** The person's hand is in the arrangement of a kehikko with it that is on screen. */
  arranging: boolean
  /** It says it holds live sessions. */
  holds: boolean
  /** The programs its server runs now; null when that cannot be told. */
  programs: readonly string[] | null
  /** What the Inbox has of it as working, or null. */
  working: string | null
}

/** Why a module is not reloaded for this agent, whatever its frame is doing; null when that is for the page to say. */
export function moduleRefusal(facts: ReloadFacts): string | null {
  const { name } = facts
  if (facts.own) return `This conversation runs in ${name}, so it cannot reload it. ${press(name)}`
  if (facts.unknownCaller && facts.runsAgents) return `Kehikot cannot tell whether this conversation runs in ${name}. ${press(name)}`
  if (facts.rule !== 'yes') return `The person does not let agents reload ${name} (its settings).`
  if (facts.pinned) return `This container shows a pinned version of ${name}, which is not reloaded for an agent.`
  if (facts.restarting) return 'Kehikot is about to restart, which loads every page again.'
  if (facts.busy) return `${name} is being started, restarted or updated.`
  if (!facts.answers) return `${name}’s server does not answer, so a reload would load nothing. Ask the person to press Restart module in its Container menu.`
  if (facts.arranging) return 'The person is arranging this kehikko: a container is being moved or resized. Try again in a moment.'
  if (facts.holds) return `${name} holds live sessions, and Kehikot cannot tell whether a reload of its page would end them. ${press(name)}`
  if (facts.programs === null) return `Kehikot cannot tell whether ${name} is running anything a reload would end. ${press(name)}`
  if (facts.programs.length) return `${name} is running ${listed(facts.programs)}, and Kehikot cannot tell whether a reload of its page would end it. ${press(name)}`
  if (facts.working) return `${name} says it is working (“${facts.working}”), and Kehikot cannot tell whether a reload would end it. ${press(name)}`
  return null
}

/** Up to four names, and how many more. */
export const listed = (names: readonly string[]): string => {
  const each = [...new Set(names)]
  return each.length > 4 ? `${each.slice(0, 4).join(', ')} and ${each.length - 4} more` : each.join(', ')
}

/* ------------------------------------------------------------------ *
 * The pace
 * ------------------------------------------------------------------ */

/** How long between two reloads of one module by agents, how many in a while, and over every module. */
export const PACE = {
  everyMs: 60_000,
  most: 3,
  withinMs: 10 * 60_000,
  mostOfAll: 10,
  allWithinMs: 60 * 60_000,
  failures: 2,
  failuresWithinMs: 30 * 60_000,
} as const

/** One reload that was made: `done` is one whose page answered. */
export interface PastReload {
  module: string
  at: number
  done: boolean
}

const minutes = (ms: number): string => {
  const n = Math.max(1, Math.ceil(ms / 60_000))
  return n === 1 ? 'a minute' : `${n} minutes`
}

/** Why it is too soon, or null. Machine-wide, over every agent: a loop in two conversations is one loop. */
export function paceRefusal(name: string, module: string, past: readonly PastReload[], now: number): string | null {
  const its = past.filter((one) => one.module === module)
  const failed = its.filter((one) => !one.done && now - one.at < PACE.failuresWithinMs)
  if (failed.length >= PACE.failures) return `${failed.length} reloads of ${name} by agents did not bring its page back. It waits for the person. ${press(name)}`
  const last = Math.max(0, ...its.map((one) => one.at))
  if (now - last < PACE.everyMs) return `${name} was reloaded by an agent less than a minute ago. Read what it shows before trying again.`
  const lately = its.filter((one) => now - one.at < PACE.withinMs)
  if (lately.length >= PACE.most) {
    const free = Math.min(...lately.map((one) => one.at)) + PACE.withinMs - now
    return `${name} was reloaded by agents ${lately.length} times in ten minutes; agents may again in ${minutes(free)}.`
  }
  const all = past.filter((one) => now - one.at < PACE.allWithinMs)
  if (all.length >= PACE.mostOfAll) {
    const free = Math.min(...all.map((one) => one.at)) + PACE.allWithinMs - now
    return `Agents have reloaded ${all.length} pages in an hour; they may again in ${minutes(free)}.`
  }
  return null
}

/* ------------------------------------------------------------------ *
 * The person's own "Reload page"
 * ------------------------------------------------------------------ */

export const RELOAD_LABEL = 'Reload page'
/** Said on the row of a container that shows a pinned version: its page is another document of another process. */
export const RELOAD_PINNED = 'This container shows a pinned version, whose page is loaded again with the kehikko'
export const RELOAD_NO_PAGE = 'It is not running, so there is no page to reload'
/** Said on the row, armed, of a module that holds live sessions: a press too many would end them. */
export const reloadArmed = 'Press again: it may end what runs in it'

/** Whether the person may reload a container's page, and why not. */
export function reloadable(one: { pinned: boolean; framed: boolean }): { ok: true } | { ok: false; why: string } {
  if (one.pinned) return { ok: false, why: RELOAD_PINNED }
  return one.framed ? { ok: true } : { ok: false, why: RELOAD_NO_PAGE }
}
