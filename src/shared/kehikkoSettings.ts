import { MODULE_ID, contextAgentSchema, skillPrefixOf, type ContextAgent, type ProvidingManifest } from 'kehikot-module-protocol'
import { z } from 'zod'


/**
 * A kehikko's own settings, as the page and the server both read them: its name and skills (kept
 * where they always were) and which agent module is the PRIMARY one when more than one is placed
 * on it. The store is `server/projects/kehikkoSettings.ts` (frame.sqlite, per project and kehikko key); the
 * window is `src/canvas/KehikkoSettings.tsx`, opened with `openKehikkoSettings`.
 *
 * ## Which modules are agent modules
 *
 * The ones whose manifest says they run agent sessions (`declares.agentSessions`, protocol 2.21.0;
 * `runsAgents` in `connections.ts`). Never by id: the host names no module.
 *
 * ## What "primary" changes
 *
 * Only news to a PLACE: what a module sends to every session at a kehikko or an epic
 * (`messages.tell`) and the host's own tracker news. A session of the primary module is handed it;
 * a session of another agent module on the same kehikko is not. A message to one session
 * (`messages.notify`, `messages.notifySession`, a session's `messages.send` to it), to a module, to
 * the project, a session's own message to a place, and the person's are handed as before.
 *
 * With no primary chosen, or the chosen one no longer on the kehikko, every session gets the news,
 * as before there was a choice. With one agent module there is nothing to choose: it gets it all.
 */

export type KehikkoSection = 'general' | 'skills' | 'agents'
export const KEHIKKO_SECTIONS: readonly KehikkoSection[] = ['general', 'skills', 'agents']

/** What is kept for one kehikko. `later` is the agent modules that were there when the person said Later. */
export interface KehikkoSettings {
  primary: string | null
  /** Does the primary's work while the primary is out of usage. Older settings omit it. */
  secondary?: string | null
  later: string[]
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
  if (agents.length === 1) return agents[0]!
  return routingPrimary(agents, settings)
}

/**
 * Whether the person should be asked to choose: two or more agent modules, none of them chosen,
 * and not put off with Later for this same set (a new agent module asks again).
 */
export function choiceDue(agents: readonly string[], settings: KehikkoSettings): boolean {
  if (agents.length < 2) return false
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
    'The primary agent gets this kehikko’s shared news: tracker news about the epic, and news modules send to the whole kehikko or epic. '
    + 'It also does the work started on this kehikko, hands out a space’s work to its sub-spaces and gets their reports. A secondary agent does all that while the primary is out of usage. '
    + 'The other agents still work normally, and still get messages meant for them directly. You can change this in Kehikko settings.',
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
  settings: z.object({ primary: z.string().nullable(), secondary: z.string().nullable().optional(), later: z.array(z.string()) }),
  agents: z.array(agentChoiceSchema),
  primary: z.string().nullable(),
  due: z.boolean(),
  /** What the modules on this kehikko are told of its agent (`agentOnWire`). Null from a server before it said one. */
  agent: contextAgentSchema.nullable().catch(null).default(null),
})
export type KehikkoSettingsAnswer = z.infer<typeof kehikkoSettingsAnswerSchema>

/**
 * What the kehikko menu says of THIS kehikko's primary agent (`Canvases.tsx`), so a person sees on the kehikko itself
 * which agent its starts and its news go to: the chosen one, or the only one there; "none chosen" with two or more and
 * none picked. Null with no agent module on it: nothing to say. Each kehikko of a project has its own.
 */
export function primaryLine(answer: Pick<KehikkoSettingsAnswer, 'agents' | 'primary'>): string | null {
  if (!answer.agents.length) return null
  const name = answer.primary === null ? null : (answer.agents.find((one) => one.id === answer.primary)?.name ?? answer.primary)
  return `primary agent: ${name ?? 'none chosen'}`
}

/* ------------------------------------------------------------ the crown */

/** Each role has a tooltip and accessible name (`PrimaryCrown.tsx`). */
export const SECONDARY_CROWN = 'Secondary agent of this kehikko'
export const PRIMARY_CROWN = 'Primary agent of this kehikko'

/** What a press that makes `name` primary says before it is made. */
export function makePrimarySaid(name: string): string {
  return `make ${name} this kehikko’s primary agent: its starts and shared news go to it`
}

/** The Container menu's row, on the primary, that makes another agent here primary instead. */
export function switchPrimarySaid(name: string): string {
  return `Make ${name} primary`
}

/**
 * Whether `module`'s container wears the crown: it is the primary agent the kehikko menu names (`primaryLine`) — the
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

/** Only the receiving module's role travels to its page. Null clears any previous crown. */
export function agentRoleFor(module: string, answer: KehikkoSettingsAnswer | null): 'primary' | 'secondary' | null {
  if (!answer) return null
  if (crowned(module, answer)) return 'primary'
  return shownSecondary(answer.agents.map((one) => one.id), answer.settings) === module ? 'secondary' : null
}

/* ------------------------------------------------------------ opening it */

export interface KehikkoSettingsLink {
  proposal?: string
  section: KehikkoSection | null
  target: string | null
  /** Which kehikko, by id; absent is the open one. */
  kehikko: number | null
}

const isSection = (value: unknown): value is KehikkoSection => typeof value === 'string' && (KEHIKKO_SECTIONS as readonly string[]).includes(value)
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
