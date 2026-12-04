import { ORCHESTRATOR_SETTINGS, spaceIdsSchema } from 'kehikot-module-protocol'

/**
 * The project orchestrator (protocol 2.122.0), as the server (`server/agents/orchestrator/`) and the page
 * (`src/canvas/OrchestratorSettings.tsx`, `src/canvas/OrchestratorLine.tsx`) share it: the person's settings and
 * their bounds, what the page is told, and the words. Pure.
 *
 * ONE conversation per project, in a space the person chose in Settings › Project, acts for the person inside
 * that project only. The choice is machine-level (`frame.sqlite`), never committed: a teammate's pull never starts
 * agents. Its limits, its depth and the answering switch are the person's, set only on the page's routes; no MCP
 * tool reaches them.
 */

export type OrchestratorCount = keyof typeof ORCHESTRATOR_SETTINGS

/** What the person set, each inside its bounds. */
export interface OrchestratorSettings {
  /** Runs of its tree at work at once (1–10, 3). */
  atWork: number
  /** Starts of its tree in an hour (1–30, 8). */
  startsAnHour: number
  /** How deep its tree may start (1–3, 2): 1 is only itself; 2 lets what it started start once more. */
  depth: number
  /** "The orchestrator may answer questions meant for me": off unless the person turns it on. */
  answersForMe: boolean
}

export const ORCHESTRATOR_DEFAULTS: OrchestratorSettings = {
  atWork: ORCHESTRATOR_SETTINGS.atWork.default,
  startsAnHour: ORCHESTRATOR_SETTINGS.startsAnHour.default,
  depth: ORCHESTRATOR_SETTINGS.depth.default,
  answersForMe: false,
}

/** One number as it is kept: a whole number inside its bounds, else null. */
export function orchestratorCountOf(which: OrchestratorCount, value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value)) return null
  const bounds = ORCHESTRATOR_SETTINGS[which]
  return value >= bounds.min && value <= bounds.max ? value : null
}

/** What the person typed, clamped inside the bounds, or null when it is not a number. */
export function orchestratorCountFromInput(which: OrchestratorCount, text: string): number | null {
  if (text.trim() === '') return null
  const n = Number(text)
  if (!Number.isFinite(n)) return null
  const bounds = ORCHESTRATOR_SETTINGS[which]
  return Math.min(bounds.max, Math.max(bounds.min, Math.round(n)))
}

/**
 * A change the settings route takes, or why not: the space (`space`, a path of ids; null takes the choice back),
 * any of the three numbers, and the answering switch. Anything else is refused whole.
 */
export type OrchestratorChange = Partial<OrchestratorSettings> & { space?: string[] | null }

export function orchestratorChange(body: unknown): { ok: true; change: OrchestratorChange } | { ok: false; why: string } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, why: 'A change is an object.' }
  const change: OrchestratorChange = {}
  for (const [key, value] of Object.entries(body)) {
    if (key === 'project') continue
    if (key === 'space') {
      if (value === null) change.space = null
      else if (spaceIdsSchema.safeParse(value).success) change.space = [...(value as string[])]
      else return { ok: false, why: 'space is a path of space ids, or null.' }
    } else if (key === 'atWork' || key === 'startsAnHour' || key === 'depth') {
      const n = orchestratorCountOf(key, value)
      if (n === null) return { ok: false, why: `${key} is a whole number from ${ORCHESTRATOR_SETTINGS[key].min} to ${ORCHESTRATOR_SETTINGS[key].max}.` }
      change[key] = n
    } else if (key === 'answersForMe') {
      if (typeof value !== 'boolean') return { ok: false, why: 'answersForMe is true or false.' }
      change.answersForMe = value
    } else return { ok: false, why: `${key.slice(0, 40)} is not an orchestrator setting.` }
  }
  return { ok: true, change }
}

/** The kinds of act it logs; every one but an answer can be taken back. */
export const ORCHESTRATOR_LOG_ACTS = ['start', 'link', 'orchestration', 'watch', 'answer'] as const
export type OrchestratorLogAct = (typeof ORCHESTRATOR_LOG_ACTS)[number]

/** One act in its log, as the page shows it. */
export interface OrchestratorLogLine {
  id: number
  act: OrchestratorLogAct
  /** What it did, in words built from names the person wrote and ids. */
  said: string
  at: number
  /** When the person took it back; null while it stands. */
  takenBack: number | null
  /** Whether Take back can be pressed: not for an answer, nor for one taken back already. */
  canTakeBack: boolean
}

/** An open watch, as the page lists it. */
export interface OrchestratorWatchLine {
  id: string
  about: string
  when: string
  why: string
  until: string
  /** Its line in the log: Take back there removes it. */
  log: number | null
}

/** Who is bound as the orchestrator: the conversation, by the module that runs it. */
export interface OrchestratorBound {
  module: string
  name: string
  session: string
}

/** The orchestrator of a project, as the page is told it. */
export interface OrchestratorView {
  /** Map and flows is on in the project: without it there is no orchestrator. */
  mapOn: boolean
  /** The space chosen, by ids and names; null: none chosen. */
  space: { ids: string[]; names: string[] } | null
  settings: OrchestratorSettings
  /** The conversation bound; null: none yet (a start may be on its way: `starting`). */
  bound: OrchestratorBound | null
  /** A conversation is being started to be bound. */
  starting: boolean
  /** Chosen and not stopped. */
  on: boolean
  /** When the person pressed Stop; null when they did not, or pressed Resume. */
  stoppedAt: number | null
  /** Its tree's runs that may be at work, its open watches, its queued starts. */
  atWork: number
  watches: OrchestratorWatchLine[]
  queued: number
  log: OrchestratorLogLine[]
  /** Every space of the project, for the picker: by ids and by names. */
  spaces: { ids: string[]; names: string[] }[]
  /** Starts by conversations are Never (Settings › Conversations): it starts nothing. */
  never: boolean
}

/**
 * The host's own Inbox list of the orchestrator's lines (host slice H2, `HOST_LISTS`): its wakes held past the hour's
 * cap, its re-starts used up. Pressed, a line opens Settings, where Start again is.
 */
export const ORCHESTRATOR_INBOX_MODULE = 'kehikko.orchestrator'
export const ORCHESTRATOR_INBOX_BY = 'Kehikot'

export const ORCHESTRATOR_WORDS = {
  heading: 'Project orchestrator',
  lead: 'One conversation, in a space you choose, runs things in this project for you: it starts work in spaces, links them, turns their own orchestrating on and off, and talks with their agents. Kept on this computer only, so a pull never starts agents.',
  needsMap: 'The orchestrator needs Map and flows on in this project.',
  space: 'Orchestrator space',
  none: 'None',
  atWork: { label: 'At work at once', about: (min: number, max: number, d: number) => `Runs it started, and what those started. ${min} to ${max}; ${d} unless you change it.` },
  startsAnHour: { label: 'Starts an hour', about: (min: number, max: number, d: number) => `By it and everything it started. ${min} to ${max}; ${d} unless you change it.` },
  depth: { label: 'How deep', about: (min: number, max: number, d: number) => `1: only it starts. 2: what it started may start once more. ${min} to ${max}; ${d} unless you change it.` },
  answers: 'The orchestrator may answer questions meant for me',
  answersAbout: 'Off: questions other agents meant for you stay yours. Questions about the work itself it may always answer.',
  never:
    'Never, whatever is set: it accepts no program’s permission request, merges nothing, publishes nothing, sends no email or message to people, spends nothing, changes none of your settings or its limits, deletes nothing, and acts in no other project. What its program does in its own shell is held by that program’s permission prompts, which only you answer; Kehikot cannot see it.',
  conversationsNever: 'Starts by agents are Never in Settings › Conversations, so the orchestrator starts nothing.',
  bindNone: 'No conversation is placed in that space. Start one there, or press Start one.',
  startOne: 'Start one',
  bindAgain: 'Bind the newest',
  starting: 'Starting a conversation to be the orchestrator…',
  bound: (name: string, session: string) => `Bound: a conversation of ${name} (${session}).`,
  stopped: 'Stopped. Everything it started is held: no message reaches them or comes from them, and their acting calls are refused.',
} as const

/**
 * Where a door call stands with the orchestrator of its project (`Orchestration.who` on the server): the bound
 * orchestrator, a conversation of its tree (what it started, and what those started), or neither. What the guard in
 * door dispatch reads (`server/mcp/orchestratorGuard.ts`).
 */
export type OrchestratorCaller =
  | { role: 'orchestrator'; project: number; on: boolean }
  | { role: 'tree'; project: number; tree: number; depth: number; held: boolean }
  | { role: 'none' }

/** The bar's line: what it is doing, in one row. */
export function orchestratorLine(view: Pick<OrchestratorView, 'on' | 'stoppedAt' | 'bound' | 'starting' | 'atWork' | 'watches'>): string {
  const counts = `${view.atWork} at work · ${view.watches.length} ${view.watches.length === 1 ? 'watch' : 'watches'}`
  if (view.stoppedAt !== null) return `Orchestrator stopped · ${counts}`
  if (!view.bound) return view.starting ? 'Orchestrator is starting' : 'Orchestrator has no conversation'
  return `Orchestrator is running things · ${counts}`
}
