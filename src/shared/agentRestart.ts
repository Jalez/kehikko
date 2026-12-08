import { listed, type AgentRule, type FrameFacts } from './frameReload.ts'

/**
 * An agent restarting a module's server (`restart_module`): every rule, shared by the server, which
 * judges, the person's settings window, which says them, and the tests.
 *
 * ## What a restart is
 *
 * The module's server stopped and started again as the app starts it, from what is installed: the
 * same path as the person's "Restart module" (`server/modules/restartModule.ts`), with no update, pin,
 * data migration or port change. Every page of the module, in every window and on every kehikko,
 * gets a new document once the new process answers. It is the larger of the two doors: a page that
 * is stuck is `reload_container`'s.
 *
 * ## What it must never end
 *
 * The same two things as a reload, by the same facts (`frameReload.ts`): the person's words and what
 * runs. A restart reaches every page of the module, so every window showing it is asked, and any one
 * of them that the person is in, or has used since it loaded, refuses. What runs is refused unless the
 * person let agents restart that module over running work. What cannot be told counts as there.
 *
 * ## How far agents may go
 *
 * The person's rule, per module, for this computer: never, ask (the default) or allowed. Asked is an
 * item in the Inbox the person answers; nothing is restarted until they do.
 */

/** What the person lets agents do: one line of the settings window, with its words. */
export const RESTART_RULES: readonly { rule: AgentRule; label: string }[] = [
  { rule: 'never', label: 'Never' },
  { rule: 'ask', label: 'Ask me' },
  { rule: 'yes', label: 'Allowed' },
]
export const MAY_RESTART = 'Agents may restart it'
export const mayRestartSaid = (name: string): string =>
  `When ${name}’s server hangs or does not answer. Never while you are in its page or have used it since it loaded. For this computer.`
export const OVER_WORK = 'Even while it runs something'
export const overWorkSaid = (name: string): string => `A restart ends what ${name} is running: a shell, a job, a session.`

export const NOTHING_RESTARTED = 'Nothing was restarted.'
const press = (name: string) => `Ask the person to press Restart module in ${name}’s Container menu.`

/** What the host knows of a module, of who is asking, and of every page that shows the module. */
export interface RestartFacts {
  name: string
  /** The conversation's own module: its place token's, or its process's. */
  own: boolean
  /** Neither its token nor its process could be told. */
  unknownCaller: boolean
  runsAgents: boolean
  rule: AgentRule
  /** The person let agents restart it over running work. */
  overWork: boolean
  /** Why it is not this host's to restart (started outside Kehikot, no registration, not startable), or null. */
  notOurs: string | null
  /** The person pressed Stop: it stays stopped until they press Start. */
  stopped: boolean
  busy: boolean
  restarting: boolean
  holds: boolean
  programs: readonly string[] | null
  working: string | null
  /** What each window showing it says of its page. */
  frames: readonly FrameFacts[]
}

export type RestartJudged = { refused: string } | { ask: true } | null

/**
 * Why a module is not restarted for this agent (`refused`), that the person is to be asked (`ask`),
 * or null: it may be restarted now.
 */
export function restartRefusal(facts: RestartFacts): RestartJudged {
  const { name } = facts
  const no = (text: string): RestartJudged => ({ refused: text })
  if (facts.own) return no(`This conversation runs in ${name}, so it cannot restart it. ${press(name)}`)
  if (facts.unknownCaller && facts.runsAgents) return no(`Kehikot cannot tell whether this conversation runs in ${name}. ${press(name)}`)
  if (facts.rule === 'never') return no(`The person does not let agents restart ${name} (its settings).`)
  if (facts.notOurs) return no(`${facts.notOurs}.`)
  if (facts.stopped) return no(`The person stopped ${name}; it stays stopped until they start it.`)
  if (facts.restarting) return no('Kehikot is about to restart, which starts every module again.')
  if (facts.busy) return no(`${name} is being started, restarted or updated.`)
  const frames = facts.frames.filter((one) => one.framed)
  if (frames.some((one) => one.focused)) return no(`The person is in ${name} and may be typing. ${press(name)}`)
  if (frames.some((one) => one.used && one.greeted)) {
    return no(`The person has used ${name}’s page since it loaded, and Kehikot cannot tell whether it holds text they have not saved. ${press(name)}`)
  }
  if (!facts.overWork) {
    const work = workOf(facts, frames)
    if (work) return no(`${work} The person has not let agents restart ${name} while it runs something (its settings). ${press(name)}`)
  }
  return facts.rule === 'ask' ? { ask: true } : null
}

/** What a module runs that a restart would end, in a sentence, or null. What cannot be told counts. */
export function workOf(facts: Pick<RestartFacts, 'name' | 'holds' | 'programs' | 'working'>, frames: readonly FrameFacts[] = []): string | null {
  const { name } = facts
  if (facts.holds) return `${name} holds live sessions, which a restart ends.`
  if (facts.programs === null) return `Kehikot cannot tell whether ${name} is running anything a restart would end.`
  if (facts.programs.length) return `${name} is running ${listed(facts.programs)}, which a restart ends.`
  if (facts.working) return `${name} says it is working (“${facts.working}”).`
  if (frames.some((one) => one.running)) return `A run in ${name}’s header is busy.`
  return null
}

/* ------------------------------------------------------------------ *
 * The pace
 * ------------------------------------------------------------------ */

/** Once in five minutes per module, over all agents; two that did not come back wait for the person. */
export const RESTART_PACE = {
  everyMs: 5 * 60_000,
  failures: 2,
  failuresWithinMs: 30 * 60_000,
} as const

/** One restart an agent made (or the person made on its ask): `done` is one whose server answered again. */
export interface PastRestart {
  module: string
  at: number
  done: boolean
}

/** Why it is too soon, or null. Read from the record, so a loop across two conversations is one loop. */
export function restartPaceRefusal(name: string, module: string, past: readonly PastRestart[], now: number): string | null {
  const its = past.filter((one) => one.module === module)
  const failed = its.filter((one) => !one.done && now - one.at < RESTART_PACE.failuresWithinMs)
  if (failed.length >= RESTART_PACE.failures) return `${failed.length} restarts of ${name} by agents did not bring it back. It waits for the person, whose Inbox says so.`
  const last = Math.max(0, ...its.map((one) => one.at))
  if (now - last < RESTART_PACE.everyMs) return `${name} was restarted by an agent less than five minutes ago. Read what it shows before trying again.`
  return null
}

/** Whether this failure is the one that makes it wait for the person. */
export const failedTwice = (module: string, past: readonly PastRestart[], now: number): boolean =>
  past.filter((one) => one.module === module && !one.done && now - one.at < RESTART_PACE.failuresWithinMs).length >= RESTART_PACE.failures

/* ------------------------------------------------------------------ *
 * The person's Inbox
 * ------------------------------------------------------------------ */

/** The host's own list an agent's ask and a restart that did not come back are said in (`HOST_LISTS`). */
export const RESTARTS_MODULE = 'kehikko.restarts'
export const RESTARTS_BY = 'Kehikot'
/** The choices of both, exactly. */
export const RESTART_CHOICES = { yes: 'Restart it', no: 'Not now' } as const
export const askId = (record: number): string => `ask:${record}`
export const failedId = (record: number): string => `failed:${record}`

/** The record an item of the list stands for, or null. */
export function restartRecordOf(id: string): { kind: 'ask' | 'failed'; record: number } | null {
  const found = /^(ask|failed):([1-9]\d{0,14})$/.exec(id)
  return found ? { kind: found[1] as 'ask' | 'failed', record: Number(found[2]) } : null
}

/** The marker of the host's word to the conversation that asked. */
export const RESTARTS_NOTE = '⟦Restarts · note⟧'
