import { LIMITS } from 'kehikot-module-protocol'

import type { CheckoutBase } from './spaceCheckout.ts'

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
 * How many a conversation may start without the person being asked: theirs to change, for this computer
 * (Settings › Conversations, `server/settings/startsRule.ts`), and counted in each project.
 *
 *  - `running`: how many conversations started so may be at work at once in a project. One whose module
 *    does not say whether it is counts as one that is, for `countsMs`.
 *  - `hour`: how many may be started in a project within an hour, whatever became of them.
 *
 * A whole number within the bounds, or it is not one. Zero is what Never is for.
 */
export const STARTS_MOST = { running: { min: 1, max: 10, default: 4 }, hour: { min: 1, max: 60, default: 12 } } as const
export type StartsCount = keyof typeof STARTS_MOST
export type StartsMost = Record<StartsCount, number>
export const STARTS_COUNTS = ['running', 'hour'] as const satisfies readonly StartsCount[]
export const STARTS_MOST_DEFAULT: StartsMost = { running: STARTS_MOST.running.default, hour: STARTS_MOST.hour.default }

/** One of the numbers as it is kept: a whole number inside its bounds, else null. */
export function startsCountOf(which: StartsCount, value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null
  return value >= STARTS_MOST[which].min && value <= STARTS_MOST[which].max ? value : null
}

/** What the person typed, inside the bounds (clamped), or null when it is not a number. */
export function startsCountFromInput(which: StartsCount, text: string): number | null {
  if (text.trim() === '') return null
  const n = Number(text)
  if (!Number.isFinite(n)) return null
  return Math.min(STARTS_MOST[which].max, Math.max(STARTS_MOST[which].min, Math.round(n)))
}

/**
 * The rest of what a conversation's start is held to, held by the host in `frame.sqlite` so that a
 * restart forgets none of it. Not the person's to change.
 *
 *  - `sameMs`: how long the same title and brief is the same start, for a conversation and for a press.
 *  - Depth is 1: a conversation that was started so starts none.
 *  - `relayMs`: how long the host waits for an agent module's answer to a start (Jalez/kehikko#721). The module
 *    asks this host whether it minted the call's pass before it reads the call (`vouchHost`), and may wait
 *    `LIMITS.SERVER_ASK_MS` for that answer; a host that gave up sooner (`SERVICE_CALL_PROVIDER_MS`) cut the call
 *    off while the module was still checking it, so the module never read it and started nothing, and the start
 *    was left `unknown`. So the module's whole check, and then the protocol's own time to answer.
 */
export const START_LIMITS = { hourMs: 60 * 60_000, sameMs: 10 * 60_000, countsMs: 24 * 60 * 60_000, relayMs: LIMITS.SERVER_ASK_MS + LIMITS.SERVICE_CALL_PROVIDER_MS } as const

export const STARTS_WORDS = {
  title: 'Agents starting agents',
  lead: 'A conversation can have a module start a conversation with your agent, without asking you each time. Each one leaves a line in your Inbox, with Open.',
  legend: 'Agents may start agents',
  rules: {
    never: () => 'Never. Only you start one, in Kehikot’s own window.',
    limits: (most) => `Within limits: at most ${most.running} at work at once and ${most.hour} an hour in a project, never the same one twice within ten minutes, and one that was started so starts none itself.`,
  } satisfies Record<StartsRule, (most: StartsMost) => string>,
  counts: {
    running: { before: 'At most', after: 'at work at once' },
    hour: { before: 'At most', after: 'an hour' },
  } satisfies Record<StartsCount, { before: string; after: string }>,
  countAbout: (which: StartsCount) => `In each project. ${STARTS_MOST[which].min} to ${STARTS_MOST[which].max}; ${STARTS_MOST[which].default} unless you change it.`,
  change: 'A change holds from the next start on. A smaller number ends none that is at work.',
  press: 'What you start yourself is not counted: a module’s page asks, and Kehikot shows you what it would start every time.',
} as const

/** A change of the numbers the settings route takes: `{ most: { running, hour } }`, either or both, or null for anything else. */
export function startsMostChange(body: unknown): Partial<StartsMost> | null {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  const keys = Object.keys(body)
  if (keys.length !== 1 || keys[0] !== 'most') return null
  const { most } = body as { most?: unknown }
  if (typeof most !== 'object' || most === null || Array.isArray(most)) return null
  const said = Object.entries(most)
  if (said.length === 0) return null
  const change: Partial<StartsMost> = {}
  for (const [which, value] of said) {
    if (which !== 'running' && which !== 'hour') return null
    const count = startsCountOf(which, value)
    if (count === null) return null
    change[which] = count
  }
  return change
}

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
  /** A start for a step: Kehikot is making the step's space and its worktree, and has sent nothing yet. */
  making?: boolean
  /** A start for a step, once that was made: where it works, in words (`worksSaid`). */
  works?: string
  /** A run a parent space started that the person stopped (protocol 2.128.0): held, and said so. */
  stopped?: boolean
  /** What its module said to that Stop, in words (host slice H3): it stopped it, or why it could not and that Kehikot holds it apart. */
  stopSaid?: string
  /** A module's stop of a conversation it started, pressed in the dialog (protocol 2.125.0): what came of it, in words. */
  stop?: { outcome: 'stopped' | 'cannot' | 'notYours'; why: string }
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
  /** A call for a step of the module's plan: the space it works in and that space's worktree. Null: for no step. */
  step: StepOffer | null
}

/* ---- a start for a step: a space of its own, and that space's worktree ---- */

/**
 * What the dialog says of the worktree of a step's space, from `SpaceCheckouts.find`, which makes nothing:
 *
 *  - `found`: the space has one already, and it is used as it is (`ready`), changed files and all; or it is not
 *    as it was made (`why`), and Start says so and starts nothing.
 *  - `none`: what Start would make, from which commit, and how old that is.
 *  - `no-git`: the project has no repository of its own, so no space of it has one; it works in the project folder.
 *  - `declined`: one cannot be made (`why`), so Start starts nothing.
 */
export type StepCheckout =
  | { outcome: 'found'; folder: string; branch: string; ready: boolean; why: string; changed: number | null; notes: string[] }
  | { outcome: 'none'; folder: string; branch: string; base: CheckoutBase; notes: string[] }
  | { outcome: 'no-git'; why: string }
  | { outcome: 'declined'; why: string }

export interface StepOffer {
  /** The step, by its title in the module's plan. */
  title: string
  /** The space it works in, under the step's own: by ids and by names. `there`: an earlier start made it. */
  space: { ids: string[]; names: string[]; there: boolean }
  checkout: StepCheckout
  /** The agents offered that run in a folder they are given (`takes: ['folder']`, protocol 2.117.0). */
  takes: string[]
}

export const STEP_SAYS = {
  noSpace: 'Nothing was started: the space this step is filed in is not one of this project’s spaces.',
  deep: (most: number) => `Nothing was started: the step’s space is ${most} deep already, and spaces nest at most ${most} deep, so it cannot have a space of its own.`,
  making: 'Kehikot is making the step’s space and its worktree. This can take a minute or two.',
  stopped: 'Kehikot stopped while it was making the worktree for this start, so nothing was started. Start it again: what was made is kept, and finished.',
  failed: (why: string) => `Nothing was started: the worktree for the step’s space could not be made. ${why}`,
  space: (names: readonly string[], there: boolean) => `${names.join(' › ')}${there ? '' : ' (made when you press Start)'}`,
} as const

/** Where a start for a step works, as the dialog says it before Start, for the agent that would do it. */
export function stepRunsSaid(step: StepOffer, agent: { module: string; name: string } | null): string {
  const { checkout } = step
  if (checkout.outcome === 'no-git') return `${checkout.why} It works in the project folder, on the files as they are there now.`
  if (checkout.outcome === 'declined' || (checkout.outcome === 'found' && !checkout.ready)) return `No worktree can be had for its space: ${checkout.why} Start starts nothing until one can.`
  const making = checkout.outcome === 'none' ? ' It is made when you press Start, never before, and that can take a minute or two.' : ''
  if (agent && step.takes.includes(agent.module)) return `It works in the space’s own worktree, on its own branch.${making}`
  return `${agent?.name ?? 'The agent'} cannot be given a folder of its own yet, so it works in the project folder, on the files as they are there now. The space’s worktree is ${checkout.outcome === 'none' ? 'made' : 'kept'} all the same, for work there.${making}`
}

/** Where a start for a step works, once its space and worktree were had: kept with the start. */
export function worksSaid(had: { folder: string; branch: string } | null, agent: string, taken: boolean, space?: readonly string[]): string {
  if (!had && space && space.length === 0) return 'It works in the project folder: Root is the project itself.'
  if (!had) return 'It works in the project folder: the project has no git repository of its own, so its space has no worktree.'
  if (taken) return `It works in ${had.folder}, on the branch ${had.branch}.`
  return `${agent} works in the project folder: it cannot be given a folder of its own yet. The space’s worktree is ${had.folder}, on the branch ${had.branch}.`
}

/** Names as a sentence lists them: "A", "A and B", "A, B and C". */
const listed = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** Where the person finds a kehikko's primary agent, in the words of the header they look at (`Canvases.tsx`). */
export const PRIMARY_AT = 'Kehikko settings › Agents (the kehikko menu at the top: “kehikko settings…”, or the gear on a kehikko’s row)'

/**
 * Why a start was refused when two or more agents can start work on a kehikko and none is its primary (`taskAgentOn`),
 * naming them, the kehikko, and the one place that settles it (#632). With no agent module on the kehikko (`placed`
 * false) the agents are the installed ones, and it can have no primary until one is put on it; with two or more put
 * on it, the question asks by itself (`KehikkoSettingsHost`). Within `LIMITS.REASON`, names and all.
 *
 * Said only where the asking conversation's own agent could not take it (`asker` in `taskAgentOn`, #650): a start
 * asked by a conversation whose agent module is one of those that can goes to it, and nothing is refused. What is left
 * is a conversation whose agent is not among them (others are on the kehikko, or its program takes no task), and a
 * start with no asking conversation.
 */
export function chooseSaid(kehikko: string | null, agents: readonly string[], placed: boolean): string {
  const at = kehikko ? `the kehikko “${kehikko}”` : 'this kehikko'
  if (!placed) {
    return `Nothing was started: no agent module is on ${at}, and ${listed(agents)} are installed and can start work, so it has no primary agent. `
      + 'The person puts the one to use on it (the modules menu: “put it on this kehikko”). Then ask again.'
  }
  return `Nothing was started: ${listed(agents)} can start work on ${at}, and none of them is its primary agent. The person chooses one in ${PRIMARY_AT}. Then ask again.`
}

/** What a start that found no agent to give it to says: several and none primary (`chooseSaid`), or none at all. */
export function noAgentSaid(picked: { choose: readonly { name: string }[]; placed: boolean; kehikko?: string | null } | null | undefined): string {
  return picked?.choose.length ? chooseSaid(picked.kehikko ?? null, picked.choose.map((one) => one.name), picked.placed) : START_SAYS.noAgent
}

export const START_SAYS = {
  noAgent: 'No agent that can start work is on this kehikko. Add an agent module to it.',
  /** No agent to give a start to: several and none primary, or none (`noAgentSaid`). */
  unpicked: (picked: Parameters<typeof noAgentSaid>[0]): string => noAgentSaid(picked),
  never: 'Nothing was started: the person said agents may not start agents (Settings › Conversations). They can start it themselves.',
  depth: 'Nothing was started: a conversation that another one started may not start others. Ask the person.',
  perhapsDepth: 'Nothing was started: Kehikot does not know yet whether this conversation was started by another one. Ask again in a moment.',
  /** `most`: the person's number, as it is now. */
  running: (most: number) =>
    `Nothing was started: ${most === 1 ? 'a conversation started by an agent is' : `${most} conversations started by agents are`} at work in this project, and the person said at most ${most} at once (Settings › Conversations). Wait for one, or ask the person.`,
  hour: (most: number) =>
    `Nothing was started: agents have started ${most === 1 ? 'a conversation' : `${most} conversations`} in this project within the hour, and the person said at most ${most} an hour (Settings › Conversations). Ask the person.`,
  same: 'Nothing was started: the same title and brief was started here within the last ten minutes.',
  elsewhere: 'Nothing was done: that conversation is in another project.',
  noProject: 'Nothing was done: that conversation’s project is not one Kehikot can start work in.',
  unnamed: 'Nothing was done: the module that runs that conversation does not say which one it is.',
  notPut: 'Kehikot could not put that call together.',
  noModule: 'This host has no module registered under that id.',
  /** One start path (protocol 2.138.0): a conversation starts work only in its own space's subtree. */
  outside: (target: string, own: string) => `Nothing was started: ${target} is not in ${own} or under it. A conversation starts work only in its own space or below it; ask that space’s conversation, or the person.`,
  noSpace: 'Nothing was started: there is no such space in this project. Name it by its path of ids, as the tree has it now.',
} as const

/** What a start a parent space made is told (protocol 2.128.0): the person's limits for parents, its depth, its Stop. */
export const ORCHESTRATOR_START_SAYS = {
  running: (most: number) =>
    `Nothing was started: ${most === 1 ? 'a run' : `${most} runs`} that spaces started in their sub-spaces here ${most === 1 ? 'is' : 'are'} at work, and the person said at most ${most} at once (Settings › Project › Spaces that run their sub-spaces).`,
  hour: (most: number) =>
    `Nothing was started: spaces here have started ${most === 1 ? 'a run' : `${most} runs`} in their sub-spaces within the hour, and the person said at most ${most} an hour (Settings › Project › Spaces that run their sub-spaces).`,
  depth: (most: number) => `Nothing was started: the person lets what a space started start at most ${most} deep (Settings › Project › Spaces that run their sub-spaces). Ask your parent space’s conversation with send_message.`,
  stopped: 'Nothing was started: the person stopped this space’s running of its sub-spaces, and nothing it started may start or act until they resume it.',
} as const

/**
 * Where a start that only reads works (protocol 2.126.0), and where any start is said to work before its space is
 * had: the project's folder. Every other start works in its space's worktree (`server/agents/stepFolders.ts`,
 * `makeIn`), sent only to an agent that takes a folder (`stepRunsSaid`, `worksSaid`).
 */
export function runsIn(root: string): { folder: string; said: string } {
  return { folder: root, said: 'It works in the project folder, on the files as they are there now. Nothing is copied or checked out for it.' }
}

/** How far it got, in words, for the dialog. */
export function startSaid(state: StartState): string {
  if (state.stop) return state.stop.why
  if (state.phase === 'failed' || state.phase === 'unknown') return state.why
  if (state.making) return STEP_SAYS.making
  const works = state.works ? ` ${state.works}` : ''
  if (state.phase === 'starting') return `${state.agent.name} is starting it.${works}`
  return `${state.agent.name} started it in a new conversation${state.where ? `, kept on ${state.where}` : ''}.${works}`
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
export function startLabel(state: Pick<StartState, 'agent' | 'title' | 'phase' | 'making' | 'stopped'>): string {
  const agent = clip(state.agent.name, 40)
  const [before, after] =
    state.stopped
      ? ['Stopped with its space: “', `” with ${agent}`]
      : state.phase === 'failed'
      ? [`${agent} couldn’t start “`, '”']
      : state.phase === 'unknown'
        ? [`${agent} may not have started “`, '”']
        : state.making
          ? ['Making the worktree for “', `” with ${agent}`]
          : ['Started “', `” with ${agent}`]
  return `${before}${clip(state.title, LIMITS.ACTIVITY_LABEL - before.length - after.length)}${after}`
}

/** Who asked for it: the conversation, by the module that runs it, and the module it asked through. */
export function startDetail(asked: { by: string; session: string; through: string }, why: string): string {
  const who = `Asked for by a conversation of ${clip(asked.by, 40)} (${clip(asked.session, 12)}), through ${clip(asked.through, 40)}.`
  return clip(why ? `${who} ${why}` : who, LIMITS.ACTIVITY_DETAIL)
}
