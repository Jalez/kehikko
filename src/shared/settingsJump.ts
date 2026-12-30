import { MODULE_ID } from 'kehikot-module-protocol'
import { SUB_SPACE_RUNS_TARGETS, type SettingsSection } from './agentSettings.ts'

/**
 * An agent's jump into the person's settings (#700): the project's settings window opened at one page, with one
 * field lit, for the person to read and change. Nothing is changed for them: only they edit the values. The limits page is Project › Sub-space runs (`ProjectParents`), the limits on what spaces start in their
 * sub-spaces. Shared by the door (`server/mcp/tools/jumpSettings.ts`) and the page (`useProjectSwitch`). Pure.
 */

/** The pages an agent may open, by the name it gives, with each field it may light. */
export const SETTINGS_JUMPS = {
  'sub-space-runs': {
    section: 'runs',
    title: 'Sub-space runs',
    page: SUB_SPACE_RUNS_TARGETS.page,
    fields: { atWork: SUB_SPACE_RUNS_TARGETS.atWork, startsAnHour: SUB_SPACE_RUNS_TARGETS.startsAnHour, depth: SUB_SPACE_RUNS_TARGETS.depth },
  },
} as const satisfies Record<string, { section: SettingsSection; title: string; page: string; fields: Record<string, string> }>

export type SettingsJumpPage = keyof typeof SETTINGS_JUMPS

/** What a jump order carries to open the settings: the page's section, and the control to light. */
export interface SettingsOrder {
  settings: { section: SettingsSection; target: string; project?: number }
}

/** `settings` as an agent gave it, resolved to a section and a control; or why not, in words. */
export function settingsJumpIn(raw: unknown): { ok: true; settings: SettingsOrder['settings']; title: string; field: string | null } | { ok: false; why: string } {
  const names = [...Object.keys(SETTINGS_JUMPS), 'project-primary'].join(', ')
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, why: `settings is { page, field? }; page is one of ${names}.` }
  const said = raw as { page?: unknown; field?: unknown }
  if (said.page === 'project-primary') {
    if (typeof said.field !== 'string' || !MODULE_ID.test(said.field) || Object.keys(raw).length !== 2)
      return { ok: false, why: 'Use only page project-primary and field with the agent module id.' }
    return { ok: true, settings: { section: 'space-agents', target: said.field }, title: 'Project primary agent', field: null }
  }
  const page = typeof said.page === 'string' && Object.hasOwn(SETTINGS_JUMPS, said.page) ? SETTINGS_JUMPS[said.page as SettingsJumpPage] : null
  if (!page) return { ok: false, why: `settings.page is one of ${names}.` }
  if (said.field === undefined || said.field === null) return { ok: true, settings: { section: page.section, target: page.page }, title: page.title, field: null }
  const fields = page.fields as Record<string, string>
  if (typeof said.field !== 'string' || !Object.hasOwn(fields, said.field)) return { ok: false, why: `settings.field, when given, is one of ${Object.keys(fields).join(', ')}.` }
  return { ok: true, settings: { section: page.section, target: fields[said.field]! }, title: page.title, field: said.field }
}

/** `settings` off a jump order, spread into the order the page reads; nothing when it is not one it knows. */
export function settingsOrderIn(raw: unknown): Partial<SettingsOrder> {
  if (!raw || typeof raw !== 'object') return {}
  const { section, target, project } = raw as Record<string, unknown>
  if ((section === 'space-agents' || section === 'kehikko-agents') && typeof target === 'string' && MODULE_ID.test(target)
    && typeof project === 'number' && Number.isSafeInteger(project) && project > 0) {
    return { settings: { section: 'space-agents', target, project } }
  }
  for (const page of Object.values(SETTINGS_JUMPS)) {
    const known = [page.page, ...Object.values(page.fields)] as string[]
    if (section === page.section && typeof target === 'string' && known.includes(target)) return { settings: { section: page.section, target } }
  }
  return {}
}
