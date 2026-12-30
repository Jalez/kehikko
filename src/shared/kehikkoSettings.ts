import { MODULE_ID, contextAgentSchema, contextSchema, skillPrefixOf, type ContextAgent, type ProvidingManifest } from 'kehikot-module-protocol'
import { z } from 'zod'


/**
 * Agent choices are local to the project and space. Layouts supply visible candidates.
 * Missing explicit choices never authorize another agent. Direct messages keep their
 * addressee. The legacy layout helpers remain for the migration fixtures.
 */

export type KehikkoSection = 'general' | 'skills' | 'agents'
export const KEHIKKO_SECTIONS = ['general', 'skills'] as const

/** What is kept for one kehikko. `later` is the agent modules that were there when the person said Later. */
export interface KehikkoSettings {
  conflict?: boolean
  primary: string | null
  /** Does the primary's work while the primary is out of usage. Older settings omit it. */
  secondary?: string | null
  tertiary?: string | null
  later: string[]
}

/** Use live placements even while the server is catching up with a layout edit. */
export function missingSpaceAgents(settings: KehikkoSettings | null, placed: readonly string[]): string[] {
  if (!settings || settings.conflict) return []
  const roles = [settings.primary, settings.secondary, settings.tertiary]
  const assigned = new Set(roles.filter((id): id is string => !!id))
  return placed.some(id => assigned.has(id)) ? [] : [...assigned]
}

export const NO_SETTINGS: KehikkoSettings = { primary: null, later: [] }

/** An agent module on a kehikko, as the choice draws it: its icon and name, like its tile. */
export interface AgentChoice {
  id: string
  name: string
  icon: string | null
}

/**
 * The primary that routing uses: the chosen module while it is on the kehikko and there is more
 * than one agent module to choose between; otherwise none, and everyone gets the news.
 */
export function routingPrimary(agents: readonly string[], settings: KehikkoSettings): string | null {
  if (agents.length < 2) return null
  return settings.primary !== null && agents.includes(settings.primary) ? settings.primary : null
}

/** The primary as the person reads it: the chosen one, or the only agent module (implicitly). */
export function shownPrimary(agents: readonly string[], settings: KehikkoSettings): string | null {
  if (settings.conflict || settings.primary && !agents.includes(settings.primary)) return null
  if (agents.length === 1) return agents[0]!
  return routingPrimary(agents, settings)
}

/**
 * Whether the person should be asked to choose: two or more agent modules, none of them chosen,
 * and not put off with Later for this same set (a new agent module asks again).
 */
export function choiceDue(agents: readonly string[], settings: KehikkoSettings): boolean {
  if (settings.primary || settings.conflict || agents.length < 2) return false
  if (routingPrimary(agents, settings) !== null) return false
  return !agents.every((one) => settings.later.includes(one))
}

/**
 * What every module on a kehikko is told of its agent (`context.agent`, protocol 2.148.0): the primary
 * as the person reads it (`shownPrimary`: the chosen one, or the only one there), by the name the
 * person knows it by, and how its program spells a skill when its manifest says
 * (`declares.agentSessions.skillPrefix`). Null when there is no agent module, or several and none
 * chosen. Read off the manifest, never the id: the host names no module. The same for a kehikko at
 * Root and at any depth of the tree: a kehikko's settings do not depend on where it stands.
 */
export function agentOnWire(
  primary: string | null,
  agents: readonly Pick<AgentChoice, 'id' | 'name'>[],
  manifestOf: (id: string) => Pick<ProvidingManifest, 'declares'> | null | undefined,
): ContextAgent | null {
  if (primary === null) return null
  const name = agents.find((one) => one.id === primary)?.name
  const prefix = skillPrefixOf(manifestOf(primary))
  const said = contextAgentSchema.safeParse({ name, ...(prefix ? { skillPrefix: prefix } : {}) })
  return said.success ? said.data : null
}

/** Whether news to a place is handed to a session of `module` at this kehikko. */
export function takesPlaceNews(module: string, agents: readonly string[], settings: KehikkoSettings): boolean {
  const primary = routingPrimary(agents, settings)
  return primary === null || module === primary
}

/** What the person is told above the choice: what `takesPlaceNews` does, in plain words. */
export const PRIMARY_SAID = {
  title: 'Which agent is primary here?',
  lede: 'This kehikko has more than one agent. Choose the one that should get its shared news.',
  implications:
    'The primary agent gets this space’s shared news and new work, delegates to sub-spaces and receives their reports. '
    + 'If it runs out of usage, new work goes to the secondary, then the tertiary. Direct messages keep their recipients. '
    + 'Use the gear beside a space to change these choices in Space settings.',
  none: 'No primary agent is chosen, so every agent here gets the shared news.',
  later: 'You chose Later: every agent here gets the shared news until you choose a primary one.',
  one: 'Only one agent is on this kehikko, so it gets the shared news. Add another and you will be asked which one is primary.',
  zero:
    'No agent module is on this kehikko, so it has no primary agent, and work an agent starts here cannot be given to one of the installed agents when several can do it. '
    + 'Put the one to use on this kehikko (the modules menu, “put it on this kehikko”); with two or more on it, you choose the primary one here.',
} as const

/* ------------------------------------------------------------ the page's door */

export const agentChoiceSchema = z.object({ id: z.string(), name: z.string(), icon: z.string().nullable() })
export const kehikkoSettingsAnswerSchema = z.object({
  settings: z.object({ conflict: z.boolean().optional(), primary: z.string().nullable(), secondary: z.string().nullable().optional(), tertiary: z.string().nullable().optional(), later: z.array(z.string()) }),
  agents: z.array(agentChoiceSchema),
  primary: z.string().nullable(),
  due: z.boolean(),
  /** What the modules on this kehikko are told of its agent (`agentOnWire`). Null from a server before it said one. */
  agent: contextAgentSchema.nullable().catch(null).default(null),
})
export type KehikkoSettingsAnswer = z.infer<typeof kehikkoSettingsAnswerSchema>

/* ------------------------------------------------------------ the crown */

/** Each role has a tooltip and accessible name (`PrimaryCrown.tsx`). */
export const TERTIARY_CROWN = 'Tertiary agent of this space'
export const SECONDARY_CROWN = 'Secondary agent of this space'
export const PRIMARY_CROWN = 'Primary agent of this space'

/** What a press that makes `name` primary says before it is made. */
export function makePrimarySaid(name: string): string {
  return `make ${name} this space’s primary agent: its starts and shared news go to it`
}

/** The Container menu's row, on the primary, that makes another agent here primary instead. */
export function switchPrimarySaid(name: string): string {
  return `Make ${name} primary`
}

/**
 * Whether `module`'s container wears the crown: it is this space’s primary agent — the
 * one chosen, or the only agent there — and is on this kehikko. With two or more and none chosen, none is crowned.
 */
export function crowned(module: string, answer: Pick<KehikkoSettingsAnswer, 'agents' | 'primary'> | null): boolean {
  if (!answer || answer.primary !== module) return false
  return answer.agents.some((one) => one.id === module)
}

/** What an agent module's container offers about the primary: absent for a module that is not an agent here. */
export function primaryOffer(module: string, answer: Pick<KehikkoSettingsAnswer, 'agents' | 'primary'> | null): { crowned: boolean; others: { id: string; name: string }[] } | null {
  if (!answer || !answer.agents.some((one) => one.id === module)) return null
  return { crowned: crowned(module, answer), others: answer.agents.filter((one) => one.id !== module).map(({ id, name }) => ({ id, name })) }
}

export function shownSecondary(agents: readonly string[], settings: KehikkoSettings): string | null {
  const primary = routingPrimary(agents, settings)
  const id = settings.secondary
  return primary && id && id !== primary && agents.includes(id) ? id : null
}

export function shownTertiary(agents: readonly string[], settings: KehikkoSettings): string | null {
  const { primary, secondary, tertiary } = settings
  return !settings.conflict && primary && secondary && primary !== secondary && tertiary &&
    tertiary !== primary && tertiary !== secondary && agents.includes(tertiary) ? tertiary : null
}

export function agentRoleFor(module: string, answer: KehikkoSettingsAnswer | null): 'primary' | 'secondary' | 'tertiary' | null {
  if (!answer) return null
  if (crowned(module, answer)) return 'primary'
  const agents = answer.agents.map(one => one.id)
  if (shownSecondary(agents, answer.settings) === module) return 'secondary'
  return shownTertiary(agents, answer.settings) === module ? 'tertiary' : null
}

// Ask the installed protocol once. The older host clears the previous role, and
// older module pages also clear an unfamiliar role when parsing a newer host's context.
const wireTertiary = contextSchema.shape.agentRole.parse('tertiary') ?? null

export function wireAgentRole(module: string, answer: KehikkoSettingsAnswer | null) {
  const role = agentRoleFor(module, answer)
  return role === 'tertiary' ? wireTertiary : role
}

/* ------------------------------------------------------------ opening it */

export interface KehikkoSettingsLink {
  proposal?: string
  section: KehikkoSection | null
  target: string | null
  /** Which kehikko, by id; absent is the open one. */
  kehikko: number | null
}

const isSection = (value: unknown): value is KehikkoSection => value === 'agents' || (typeof value === 'string' && (KEHIKKO_SECTIONS as readonly string[]).includes(value))
const TARGET = /^[a-z0-9][a-z0-9-]{0,63}$/

/** Read an open event's detail, whatever was put in it. */
export function kehikkoLinkOf(detail: unknown): KehikkoSettingsLink {
  if (!detail || typeof detail !== 'object') return { section: null, target: null, kehikko: null }
  const { section, target, kehikko, proposal } = detail as Record<string, unknown>
  return {
    ...(section === 'agents' && target === 'project-primary' && typeof proposal === 'string' && MODULE_ID.test(proposal) ? { proposal } : {}),
    section: isSection(section) ? section : null,
    target: typeof target === 'string' && TARGET.test(target) ? target : null,
    kehikko: typeof kehikko === 'number' && Number.isInteger(kehikko) && kehikko > 0 ? kehikko : null,
  }
}
