import type { AgentSetupChoice } from 'kehikot-module-protocol'
import type { CheckoutCare } from './checkoutCare.ts'

import { GITHUB_SHARE_TARGET } from './githubShare.ts'
import type { PickerSorts, Visits } from './pickerOrder.ts'
import type { NoticeSettings } from './trackerNotices.ts'
import { APPEARANCE_TARGET, type AppearanceAnswer } from './appearance.ts'
import type { StartsMost, StartsRule } from './serviceCalls.ts'
import { PROJECT_SETTINGS_TITLE } from './settingsPlaces.ts'

/**
 * Whether the person's agent program uses every module's tools and skills in conversations started
 * outside Kehikot too: the words and the pure parts, shared by the page (`src/canvas/Settings.tsx`)
 * and the server (`server/settings/agentSettings.ts`, `server/settings/agentSetup.ts`, `server/agents/agentSync.ts`).
 *
 * ## Who owns the choice
 *
 * The agent module whose program it sets up (protocol 2.91.0, `agent.setup`): it is that module's own
 * machine setting, shown in its own settings window (from its container's menu, or its row in Kehikko modules). The host never asks for it. It
 * reads the choice at the module's settings door and keeps a copy here (`AgentSettings`, one row of
 * `frame.sqlite`), which the sync acts on while the module sleeps (`server/settings/agentSetup.ts`).
 *
 * ## Who writes the program's configuration
 *
 * This host (`server/agents/agentSync.ts`, through `register.ts` and `skills.ts`): it runs while modules
 * sleep, sees modules installed, moved and uninstalled, and a module's Tools and Skills windows write
 * the same configuration through the same code. A setting is a choice the person made, not a default
 * this host made for them: off until they turn it on.
 */

/**
 * The stored copy's shape, kept as it was when the host held the choice itself (before 2.91.0), so a
 * row written then reads the same. `providers` and `asked` are no longer asked of anyone: a choice read
 * from the module is written with both on, and its own switches say the rest.
 */
export interface Providers {
  claudeCode: { enabled: boolean }
}

/** One kind of thing kept set up: on for every module, except the ones named. */
export interface Automatic {
  auto: boolean
  /** Module ids left to the person. */
  except: string[]
}

export interface AgentSettings {
  providers: Providers
  /** Each module's MCP door in the agent's user-wide server list. */
  tools: Automatic
  /** Each module's skills in the agent's personal skills folder. */
  skills: Automatic
  /** Whether the one-time question was answered. Until it is, nothing automatic happens. */
  asked: boolean
}

export const DEFAULT_SETTINGS: AgentSettings = {
  providers: { claudeCode: { enabled: true } },
  tools: { auto: true, except: [] },
  skills: { auto: true, except: [] },
  asked: false,
}

const EXCEPT_MAX = 500
const ID_MAX = 64

const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= ID_MAX

function exceptIn(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > EXCEPT_MAX || !value.every(isId)) return null
  return [...new Set(value)].sort()
}

function automaticIn(value: unknown, was: Automatic): Automatic | null {
  if (value === undefined) return was
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as { auto?: unknown; except?: unknown }
  if (raw.auto !== undefined && typeof raw.auto !== 'boolean') return null
  const except = raw.except === undefined ? was.except : exceptIn(raw.except)
  if (except === null) return null
  return { auto: raw.auto ?? was.auto, except }
}

/**
 * A change to the settings, read strictly: a key this does not know, or a value
 * of the wrong kind, refuses the whole change. Absent keys keep what `was` has.
 */
export function settingsPatched(was: AgentSettings, raw: unknown): AgentSettings | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const body = raw as Record<string, unknown>
  for (const key of Object.keys(body)) if (!['providers', 'tools', 'skills', 'asked'].includes(key)) return null
  let providers = was.providers
  if (body.providers !== undefined) {
    const given = body.providers as { claudeCode?: { enabled?: unknown } } | null
    if (!given || typeof given !== 'object' || Array.isArray(given)) return null
    for (const key of Object.keys(given)) if (key !== 'claudeCode') return null
    if (given.claudeCode !== undefined) {
      if (!given.claudeCode || typeof given.claudeCode.enabled !== 'boolean') return null
      providers = { ...providers, claudeCode: { enabled: given.claudeCode.enabled } }
    }
  }
  const tools = automaticIn(body.tools, was.tools)
  const skills = automaticIn(body.skills, was.skills)
  if (!tools || !skills) return null
  if (body.asked !== undefined && typeof body.asked !== 'boolean') return null
  return { providers, tools, skills, asked: (body.asked as boolean | undefined) ?? was.asked }
}

/** What is stored, read leniently: anything unreadable is the default. */
export function settingsStored(raw: unknown): AgentSettings {
  return settingsPatched(DEFAULT_SETTINGS, raw) ?? DEFAULT_SETTINGS
}

/** One module put on or taken off a list of exceptions. */
export function excepting(settings: AgentSettings, kind: 'tools' | 'skills', module: string, out: boolean): AgentSettings {
  const now = new Set(settings[kind].except)
  if (out) now.add(module)
  else now.delete(module)
  return { ...settings, [kind]: { ...settings[kind], except: [...now].sort() } }
}

/** Whether the sync may act on its own at all for this kind. */
export function active(settings: AgentSettings, kind: 'tools' | 'skills'): boolean {
  return settings.asked && settings.providers.claudeCode.enabled && settings[kind].auto
}

/** Whether the sync keeps this module's tools or skills set up. */
export function automatic(settings: AgentSettings, kind: 'tools' | 'skills', module: string): boolean {
  return active(settings, kind) && !settings[kind].except.includes(module)
}

/**
 * What the stored settings mean as the module's choice: on only where the sync acted on its own
 * (`active`), with the person's exceptions. How a choice made in the host's own Settings before 2.91.0
 * is carried over to the agent module, so nothing the person set up changes: an unanswered question,
 * or the agent switched off, is off.
 */
export function carriedChoice(settings: AgentSettings): AgentSetupChoice {
  return {
    tools: { auto: active(settings, 'tools'), except: [...settings.tools.except] },
    skills: { auto: active(settings, 'skills'), except: [...settings.skills.except] },
  }
}

/** The module's choice as the stored copy keeps it. */
export function choiceSettings(choice: AgentSetupChoice): AgentSettings {
  return {
    providers: { claudeCode: { enabled: true } },
    tools: { auto: choice.tools.auto, except: [...new Set(choice.tools.except)].sort() },
    skills: { auto: choice.skills.auto, except: [...new Set(choice.skills.except)].sort() },
    asked: true,
  }
}

/**
 * The agent module that holds the choice (`agent.setup`), as Settings names it: its id, its registered
 * name and the program it says it sets up. The host never names one of its own accord.
 */
export interface SetupHolder {
  module: string
  name: string
  program: string
}

/** What the Tools and Skills sections say about who holds the choice. */
export function heldSays(holder: SetupHolder | null | undefined): string {
  return holder
    ? `Chosen in ${holder.name}’s settings, for ${holder.program}. Kehikot keeps it set up as chosen there.`
    : 'No agent module here offers this choice now. What was last chosen is kept; the agent module that offers it holds the choice.'
}

/* ---- what the sync found ---- */

/**
 * Where one module's door stands for the agent.
 *
 * - `connected`: the agent's list has an entry pointing at it.
 * - `missing`: it has none (and the sync is not keeping it, or has not run yet).
 * - `excepted`: the person left this module out.
 * - `asleep`: the module is not answering and has never been seen running, so
 *   where its door is is not known. It is connected the next time it runs. A
 *   module that is not answering and HAS run is connected from the door it had
 *   then, and is `connected` (`toolSays` adds "not running now").
 * - `conflict`: an entry of its name points elsewhere and Kehikot did not make it.
 * - `refused`: the name its manifest asks for is taken (`nameRefusal`).
 * - `failed`: the claude command did not do it; tried again later.
 */
export type ToolState = 'connected' | 'missing' | 'excepted' | 'asleep' | 'conflict' | 'refused' | 'failed'

export const TOOL_STATE_SAYS: Record<ToolState, string> = {
  connected: 'Connected',
  missing: 'Not connected',
  excepted: 'Left to you',
  asleep: 'Not running',
  conflict: 'Name taken',
  refused: 'Name refused',
  failed: 'Failed, trying again',
}

/** Where one skill stands; the Skills window's statuses plus the two the sync adds. */
export type SkillState = 'absent' | 'installed' | 'outdated' | 'edited' | 'taken' | 'excepted' | 'failed' | 'bound' | 'agent'

export const SKILL_STATE_SAYS: Record<SkillState, string> = {
  absent: 'Not installed',
  installed: 'Installed',
  outdated: 'Outdated',
  edited: 'Changed by you',
  taken: 'Name taken',
  excepted: 'Left to you',
  failed: 'Failed, trying again',
  bound: 'On a kehikko only',
  agent: 'Kept by its module',
}

export interface ModuleSync {
  id: string
  name: string
  /** Null for a module with no MCP door. */
  tools: ToolState | null
  /**
   * `bound`, for a kehikko-bound skill (protocol 2.12.0): where it works, in words (`boundSays`),
   * whatever its state. Such a skill is never installed for every conversation.
   */
  skills: { name: string; state: SkillState; bound?: string; agent?: string }[]
  /** Whether it was answering, so its door and skills could be read. */
  answering: boolean
}

export interface SyncStatus {
  /** When the last run ended, or null before the first. */
  at: number | null
  running: boolean
  modules: ModuleSync[]
  /** The sentences of the one quiet Inbox item, if any. */
  problems: string[]
}

export const EMPTY_STATUS: SyncStatus = { at: null, running: false, modules: [], problems: [] }

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** One module's tools, in words: a connected module that is stopped says so. */
export function toolSays(row: Pick<ModuleSync, 'tools' | 'answering'>): string {
  if (!row.tools) return ''
  if (row.tools === 'connected' && !row.answering) return 'Connected (not running now)'
  return TOOL_STATE_SAYS[row.tools]
}

/** "14 connected (3 not running now), 1 left to you" — the tools section's status line. */
export function toolsSaid(status: SyncStatus): string {
  const states = status.modules.flatMap((one) => (one.tools ? [one.tools] : []))
  if (states.length === 0) return status.at === null ? 'Not looked yet.' : 'No module offers tools.'
  const by = (state: ToolState) => states.filter((one) => one === state).length
  const stopped = status.modules.filter((one) => one.tools === 'connected' && !one.answering).length
  const parts = [`${by('connected')} connected${stopped ? ` (${stopped} not running now)` : ''}`]
  if (by('missing')) parts.push(`${by('missing')} not connected`)
  if (by('excepted')) parts.push(`${by('excepted')} left to you`)
  if (by('asleep')) parts.push(`${by('asleep')} not running`)
  const trouble = by('conflict') + by('refused') + by('failed')
  if (trouble) parts.push(`${count(trouble, 'problem')}`)
  return parts.join(', ')
}

/** The skills section's status line, edited and taken names said. */
export function skillsSaid(status: SyncStatus): string {
  const states = status.modules.flatMap((one) => one.skills.map((skill) => skill.state))
  if (states.length === 0) return status.at === null ? 'Not looked yet.' : 'No running module offers skills.'
  const by = (state: SkillState) => states.filter((one) => one === state).length
  const parts = [`${by('installed')} installed`]
  if (by('outdated')) parts.push(`${by('outdated')} outdated`)
  if (by('absent')) parts.push(`${by('absent')} not installed`)
  if (by('excepted')) parts.push(`${by('excepted')} left to you`)
  if (by('edited')) parts.push(`${by('edited')} changed by you`)
  if (by('taken')) parts.push(`${by('taken')} name taken`)
  if (by('failed')) parts.push(`${by('failed')} failed`)
  if (by('bound')) parts.push(`${by('bound')} only on a kehikko`)
  if (by('agent')) parts.push(`${by('agent')} kept by ${by('agent') === 1 ? 'its module' : 'their modules'}`)
  return parts.join(', ')
}

/* ---- the Inbox ---- */

/** The module id the sync's Inbox lines and its one problem item are filed under. */
export const SETTINGS_INBOX_MODULE = 'kehikko.settings'
/** The one quiet item's id. */
export const SYNC_TROUBLE_ID = 'agent-setup'

/* ---- reaching Settings from anywhere on the page ---- */

/**
 * The window event that opens Settings. Also the desktop shell's way in: an app
 * menu "Settings…" item can `eval` `window.dispatchEvent(new Event('kehikot:settings'))`
 * into the page, and nothing else is needed from the host.
 */
export const OPEN_EVENT = 'kehikot:settings'

/** "⌘," or "Ctrl+,", as a tooltip writes it. */
export function chordSaid(mac: boolean): string {
  return mac ? '⌘,' : 'Ctrl+,'
}

/** "Next that needs me" as the host writes it, in every text of its own: "⌥⇧N" or "Alt+Shift+N". */
export function nextChordSaid(mac: boolean): string {
  return mac ? '⌥⇧N' : 'Alt+Shift+N'
}

/**
 * The pages of the settings windows, in the order each window's nav lists them. Each belongs to one
 * scope (`SECTION_SCOPE`), the place its effect applies — which is where it is stored — and is shown
 * only in that scope's window: the app's (the gear in the strip), a project's (the gear on its row in the projects menu),
 * a space's (the gear beside its name), or one kehikko's (the gear on its row in the kehikko menu). A module's own settings are its own
 * window (`ModuleSettingsDialog`, from its container's menu), not a page here.
 */
export const SETTINGS_SECTIONS = [
  'tools',
  'skills',
  'hook',
  'notices',
  'modules',
  'apps',
  'computer',
  'development',
  'appearance',
  'about',
  'project',
  'runs',
  'trackers',
  'kehikko-general',
  'kehikko-skills',
  'space-agents',
] as const
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]

/**
 * Where a setting's effect applies, and so where it is kept, and which window shows it:
 * - `app`: this computer, every project (the machine directory and `frame.sqlite`);
 * - `project`: the project on screen (its `.kehikot/`, or a row keyed by its id);
 * - `kehikko`: one kehikko (rows keyed by its key, its skills folder);
 * - `module`: one module's own settings, kept by the module through its settings door.
 * Each scope is a window of its own, the same window drawn for each, titled with whose settings
 * they are (`settingsTitle`); there are no tabs between scopes. The space scope keeps agent choices by project and full space path.
 */
export type SettingsScope = 'app' | 'project' | 'kehikko' | 'space' | 'module'
/** The scopes the host's own settings window draws; a module's is the module's window. */
export type HostScope = Exclude<SettingsScope, 'module'>

export const SECTION_SCOPE: Record<SettingsSection, HostScope> = {
  tools: 'app',
  skills: 'app',
  hook: 'app',
  notices: 'app',
  modules: 'app',
  apps: 'app',
  computer: 'app',
  development: 'app',
  appearance: 'app',
  about: 'app',
  project: 'project',
  runs: 'project',
  trackers: 'project',
  'kehikko-general': 'kehikko',
  'kehikko-skills': 'kehikko',
  'space-agents': 'space',
}

/** The page each window opens at until a link or the person picks another. */
export const FIRST_PAGE: Record<HostScope, SettingsSection> = { app: 'tools', project: 'project', kehikko: 'kehikko-general', space: 'space-agents' }

/**
 * Each window's title: whose settings these are. `name` is the person's own name for the project,
 * kehikko or module (data, said as text).
 */
export function settingsTitle(scope: SettingsScope, name: string | null): string {
  switch (scope) {
    case 'app':
      return 'App settings'
    case 'project':
      return name ? `${PROJECT_SETTINGS_TITLE}: ${name}` : PROJECT_SETTINGS_TITLE
    case 'space':
      return name ? `Space settings: ${name}` : 'Space settings'
    case 'kehikko':
      return name ? `Kehikko settings: ${name}` : 'Kehikko settings'
    case 'module':
      return name ? `${name} settings` : 'Module settings'
  }
}

/** Each window's one sentence under its title: what its settings affect. */
export function scopeLead(scope: SettingsScope, name: string | null): string {
  switch (scope) {
    case 'app':
      return 'These apply to every project on this computer.'
    case 'project':
      return name ? `These apply only to the project ${name}.` : 'These apply only to the open project.'
    case 'space':
      return 'Agent choices apply across all layouts of this space.'
    case 'kehikko':
      return name ? `These apply only to the kehikko ${name}.` : 'These apply only to this kehikko.'
    case 'module':
      return name
        ? `These are ${name}’s own settings. ${name} keeps them and saves each change itself; Kehikot never writes them.`
        : 'This module’s own settings, kept by the module.'
  }
}

const isSection = (value: unknown): value is SettingsSection => (SETTINGS_SECTIONS as readonly unknown[]).includes(value)

/**
 * Where a link into Settings goes: a section, and optionally one control in it
 * (`target`, the id a control marks with `data-settings-target`). The generic
 * deep link: any button opens Settings at a control with `openSettings(section, target)`,
 * and `SettingsDialog` scrolls it into view, focuses it and lights it for a moment
 * (`src/host/settingsTarget.ts`). Controls a link may name are listed in `SETTINGS_TARGETS`. The
 * section says which window opens (`SECTION_SCOPE`); none is the app's. A module's own window is
 * opened with `openModuleSettings`, a kehikko's with `openKehikkoSettings`
 * (`host/kehikkoSettingsClient.ts`), which names the kehikko.
 */
export interface SettingsLink {
  section: SettingsSection | null
  target: string | null
}

/** Project › Sub-space runs' controls a link may name: the page's own heading, and each limit's field. */
export const SUB_SPACE_RUNS_TARGETS = { page: 'sub-space-runs', atWork: 'sub-space-at-work', startsAnHour: 'sub-space-starts', depth: 'sub-space-depth' } as const

/** The controls a button elsewhere can open Settings at. */
export const SETTINGS_TARGETS = {
  /* Kehikot's share of the GitHub limit is the same for every project: App › Trackers. */
  githubShare: { section: 'notices', target: GITHUB_SHARE_TARGET },
  /* Project settings › Trackers (`src/canvas/TrackerSettings.tsx`): the open project's sources and how they are read. */
  trackerSources: { section: 'trackers', target: 'tracker-sources' },
  trackerAdd: { section: 'trackers', target: 'tracker-add' },
  trackerMode: { section: 'trackers', target: 'tracker-mode' },
  trackerSchedule: { section: 'trackers', target: 'tracker-every' },
  trackerRemotes: { section: 'trackers', target: 'tracker-remotes' },
  trackerNews: { section: 'trackers', target: 'tracker-news' },
  appearance: { section: 'appearance', target: APPEARANCE_TARGET },
  /* Project › Sub-space runs (`ProjectParents`): the page, and each limit on it, as an agent's jump opens them (#700). */
  subSpaceRuns: { section: 'runs', target: SUB_SPACE_RUNS_TARGETS.page },
  subSpaceAtWork: { section: 'runs', target: SUB_SPACE_RUNS_TARGETS.atWork },
  subSpaceStarts: { section: 'runs', target: SUB_SPACE_RUNS_TARGETS.startsAnHour },
  subSpaceDepth: { section: 'runs', target: SUB_SPACE_RUNS_TARGETS.depth },
} as const satisfies Record<string, { section: SettingsSection; target: string }>

const TARGET_ID = /^[a-z0-9][a-z0-9-]{0,63}$/

/** What an `openSettings` event carries, read strictly: a section name (older callers), or `{ section, target }`. */
export function settingsLinkOf(detail: unknown): SettingsLink {
  if (detail === 'kehikko-agents') return { section: 'space-agents', target: null }
  if (isSection(detail)) return { section: detail, target: null }
  if (detail && typeof detail === 'object') {
    const { section, target } = detail as { section?: unknown; target?: unknown }
    return {
      section: section === 'kehikko-agents' ? 'space-agents' : isSection(section) ? section : null,
      target: typeof target === 'string' && TARGET_ID.test(target) ? target : null,
    }
  }
  return { section: null, target: null }
}

/* ---- the start hook, read only ---- */

/**
 * Whether the agent reports sessions started outside Kehikot (an agent
 * module's SessionStart hook). `on` is null when the settings file could not
 * be read. The host never writes that file.
 */
export interface StartHook {
  file: string
  on: boolean | null
}

export const START_HOOK_WHERE =
  'The agent module that offers it turns it on: open that module on a kehikko, and in its list of conversations press “Report them” beside “Sessions started outside Kehikot are not reported here.”'

/** What `GET /host/settings` answers. */
export interface SettingsAnswer {
  ok: true
  settings: AgentSettings
  status: SyncStatus
  hook: StartHook
  /** Where skills are written, for the words. */
  skillsAt: string
  /** The agent module that holds the choice (`agent.setup`), or null when none is running. Absent from an older host. */
  setup?: SetupHolder | null
  /** Tracker notices in the Inbox (`trackerNotices.ts`). Absent from an older host. */
  notices?: NoticeSettings
  /** "Keep this project's modules running", per project id: a project not listed has `default` (`server/modules/keepRunning.ts`). Absent from an older host. */
  modules?: { default: boolean; projects: Record<string, boolean> }
  /** "Keep modules up to date automatically" (`server/modules/autoUpdates.ts`). Absent from an older host. */
  updates?: { auto: boolean }
  /** Kehikot's share of the GitHub limit, a whole percent (`server/git/githubShare.ts`). Absent from an older host. */
  github?: { share: number }
  /** "Show notification colour and number" on the bar's Inbox count (`server/inbox/inboxCount.ts`). Absent from an older host. */
  inbox?: { colour: boolean }
  /** "Agents may start agents", and how many (`server/settings/startsRule.ts`). Absent from an older host, `most` too. */
  starts?: { rule: StartsRule; most?: StartsMost }
  /** Project settings › Worktree folders: ask past this many folders, and the quiet days before the Inbox asks (`server/projects/checkoutCare.ts`). Absent from an older host. */
  checkouts?: CheckoutCare
  /** How the project, epic and kehikko pickers are ordered (`server/projects/pickerOrder.ts`). Absent from an older host. */
  picker?: PickerSorts
  /** When each place was last visited (`server/projects/pickerOrder.ts`), read with the settings so the pickers need no request of their own at start-up. Absent from an older host. */
  visits?: Visits
  /** Settings › Appearance (`server/settings/appearance.ts`), and whether this machine has a row yet. Absent from an older host. */
  appearance?: AppearanceAnswer
}
