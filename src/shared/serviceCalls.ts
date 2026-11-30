import { LIMITS } from 'kehikot-module-protocol'

/**
 * A module has another module's service called through this host (`services.call`, protocol 2.116.0):
 * the words, the limits and the shapes the server (`server/agents/serviceCalls.ts`) and the page
 * (`src/host/serviceCalls.ts`, `src/canvas/StartDialog.tsx`) share. Pure.
 *
 * One operation is open today, `agent.tasks.start`: a new conversation with an agent. What is open, what
 * a caller may say and what only the host says is the protocol's table (`SERVICE_OPS`); nothing here
 * opens anything, and no module is named.
 */

/* ---- agents starting agents ---- */

/** "Agents may start agents": the person's rule for this computer. */
export const STARTS_RULES = ['never', 'limits'] as const
export type StartsRule = (typeof STARTS_RULES)[number]
export const STARTS_RULE_DEFAULT: StartsRule = 'limits'

/**
 * What a conversation may start without the person being asked, held by the host in `frame.sqlite` so
 * that a restart forgets none of it.
 *
 *  - `running`: how many conversations started so may be at work at once in a project. One whose module
 *    does not say whether it is counts as one that is, for `countsMs`.
 *  - `hour`: how many may be started in a project within an hour, whatever became of them.
 *  - `sameMs`: how long the same title and brief is the same start, for a conversation and for a press.
 *  - Depth is 1: a conversation that was started so starts none.
 */
export const START_LIMITS = { running: 4, hour: 12, hourMs: 60 * 60_000, sameMs: 10 * 60_000, countsMs: 24 * 60 * 60_000 } as const

export const STARTS_WORDS = {
  title: 'Agents starting agents',
  lead: 'A conversation can have a module start a conversation with your agent, without asking you each time. Each one leaves a line in your Inbox, with Open.',
  legend: 'Agents may start agents',
  rules: {
    never: 'Never. Only you start one, in Kehikot’s own window.',
    limits: `Within limits: at most ${START_LIMITS.running} at work at once and ${START_LIMITS.hour} an hour in a project, never the same one twice within ten minutes, and one that was started so starts none itself.`,
  } satisfies Record<StartsRule, string>,
  press: 'What you start yourself is not counted: a module’s page asks, and Kehikot shows you what it would start every time.',
} as const

/** A change the settings route takes: `{ rule }`, or null for anything else. */
export function startsRuleChange(body: unknown): StartsRule | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  const keys = Object.keys(body)
  if (keys.length !== 1 || keys[0] !== 'rule') return null
  const rule = (body as { rule?: unknown }).rule
  return (STARTS_RULES as readonly unknown[]).includes(rule) ? (rule as StartsRule) : null
}

/* ---- one start ---- */

/** How far a start got. `unknown`: nothing said whether it was done, so nothing here starts it again by itself. */
export type StartPhase = 'starting' | 'started' | 'failed' | 'unknown'

/** One start, as the page and the Inbox read it. Worked out from its row on every read; whether the conversation works now is never in it. */
export interface StartState {
  id: number
  agent: { module: string; name: string }
  title: string
  phase: StartPhase
  /** In words, when it failed or is not known. */
  why: string
  /** The kehikko it is kept on, by name; null at none. */
  where: string | null
  /** What its module opens it by: the conversation's own id once it is known, else the module's handle. */
  session: string | null
  at: number
}

/** What the page is told before it shows its dialog: what would be sent, whole, and who would do it. */
export interface StartOffer {
  /** Who asks, by its registered name. */
  from: { module: string; name: string }
  service: string
  op: string
  /** Exactly what is sent of the module's words, as `readServiceCall` read them. */
  title: string
  brief: string
  agent: { module: string; name: string } | null
  /** Two or more can and none is primary: the person chooses. */
  choose: { module: string; name: string }[]
  /** Agent modules on the kehikko too old to take one. */
  update: { module: string; name: string }[]
  /** False: the agents offered are on no container of this kehikko, so none can be its primary. */
  placed: boolean
  at: { id: number; key: string; name: string } | null
  /** The folder it works in, and what that means, in words. */
  folder: string
  runs: string
  /** The same start, when there is one already (`START_LIMITS.sameMs`). */
  had: StartState | null
}

export const START_SAYS = {
  noAgent: 'No agent that can start work is on this kehikko. Add an agent module to it.',
  choose: 'More than one agent on this kehikko can start work, and none of them is its primary agent. The person chooses one in Kehikko settings; then ask again.',
  never: 'Nothing was started: the person said agents may not start agents (Settings › Conversations). They can start it themselves.',
  depth: 'Nothing was started: a conversation that another one started may not start others. Ask the person.',
  perhapsDepth: 'Nothing was started: Kehikot does not know yet whether this conversation was started by another one. Ask again in a moment.',
  running: `Nothing was started: ${START_LIMITS.running} conversations started by agents are at work in this project, which is as many as may be. Wait for one, or ask the person.`,
  hour: `Nothing was started: agents have started ${START_LIMITS.hour} conversations in this project within the hour, which is as many as may be. Ask the person.`,
  same: 'Nothing was started: the same title and brief was started here within the last ten minutes.',
  elsewhere: 'Nothing was done: that conversation is in another project.',
  noProject: 'Nothing was done: that conversation’s project is not one Kehikot can start work in.',
  unnamed: 'Nothing was done: the module that runs that conversation does not say which one it is.',
  notPut: 'Kehikot could not put that call together.',
  noModule: 'This host has no module registered under that id.',
} as const

/**
 * Where a start works, and what that means. THE SEAM for a checkout of its own (a later change): today it
 * is the project's folder, always, and the dialog says so. Whatever makes one answers here, and the
 * relay sends what this says.
 */
export function runsIn(root: string): { folder: string; said: string } {
  return { folder: root, said: 'It works in the project folder, on the files as they are there now. Nothing is copied or checked out for it.' }
}

/** How far it got, in words, for the dialog. */
export function startSaid(state: StartState): string {
  if (state.phase === 'failed' || state.phase === 'unknown') return state.why
  if (state.phase === 'starting') return `${state.agent.name} is starting it.`
  return `${state.agent.name} started it in a new conversation${state.where ? `, kept on ${state.where}` : ''}.`
}

/* ---- the Inbox's line for what a conversation started ---- */

/** The host's own list of what conversations started (`HOST_LISTS`, `hostIds.ts`). */
export const STARTS_MODULE = 'kehikko.starts'
export const STARTS_BY = 'Kehikot'
/** How long a start's line is listed. */
export const STARTS_LISTED_MS = 24 * 60 * 60_000

export const startItemId = (id: number): string => `start:${id}`
/** The start an Inbox item of `STARTS_MODULE` is about, or null. */
export function startOfItem(id: string): number | null {
  const got = /^start:([1-9][0-9]{0,14})$/.exec(id)
  return got ? Number(got[1]) : null
}

const clip = (text: string, most: number): string => (text.length <= most ? text : `${text.slice(0, most - 1)}…`)

/** The line: what was started with whom, or that it could not be. */
export function startLabel(state: Pick<StartState, 'agent' | 'title' | 'phase'>): string {
  const agent = clip(state.agent.name, 40)
  const [before, after] =
    state.phase === 'failed' ? [`${agent} couldn’t start “`, '”'] : state.phase === 'unknown' ? [`${agent} may not have started “`, '”'] : ['Started “', `” with ${agent}`]
  return `${before}${clip(state.title, LIMITS.ACTIVITY_LABEL - before.length - after.length)}${after}`
}

/** Who asked for it: the conversation, by the module that runs it, and the module it asked through. */
export function startDetail(asked: { by: string; session: string; through: string }, why: string): string {
  const who = `Asked for by a conversation of ${clip(asked.by, 40)} (${clip(asked.session, 12)}), through ${clip(asked.through, 40)}.`
  return clip(why ? `${who} ${why}` : who, LIMITS.ACTIVITY_DETAIL)
}
