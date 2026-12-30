import { MODULE_ID as AGENT_MODULE_ID, spaceOf, type SpaceNode } from 'kehikot-module-protocol'
import { OPEN_EVENT, settingsLinkOf, type SettingsSection } from '../shared/agentSettings.ts'

/**
 * Opening a settings window from anywhere on the page, and the chord that does. Which window a
 * section opens in is `SECTION_SCOPE` (`agentSettings.ts`); a module's own window is opened by
 * `openModuleSettings`, a kehikko's by `openKehikkoSettings`.
 */

/**
 * ⌘, on a Mac and Ctrl+, elsewhere: the shortcut every Mac program uses for its
 * settings. By `key`, with no Shift or Alt, so it never meets Alt+Shift+N
 * (`App.tsx`). Keys pressed inside a module's page stay in its frame and never
 * reach here; that is the frame's boundary, not a choice.
 */
export function isSettingsChord(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, mac: boolean): boolean {
  if (event.key !== ',' || event.altKey || event.shiftKey) return false
  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
}

/** Whether this page runs on a Mac, for the chord and how it is written. */
export function onMac(): boolean {
  if (typeof navigator === 'undefined') return true
  const platform = (navigator as { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? ''
  return /mac/i.test(platform) || (!platform && /Mac OS X/.test(navigator.userAgent ?? ''))
}

/**
 * Open a settings window, wherever it is mounted: the window of the section's scope at that section
 * when one is named (the app's when none is), and at one control in it when `target` is.
 */
export function openSettings(section?: SettingsSection, target?: string): void {
  if (typeof window === 'undefined') return
  const detail = target ? { section: section ?? null, target } : (section ?? null)
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail }))
}

/** The window event that opens one module's own settings window. */
export const MODULE_OPEN_EVENT = 'kehikot:open-module-settings'
const MODULE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

/**
 * Open one module's own settings window (the one its container's menu opens): from its row in the
 * modules menu, and from a line that says a choice is that module's. At one of its settings when
 * `target` is.
 */
export function openModuleSettings(module: string, target?: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(MODULE_OPEN_EVENT, { detail: { module, target: target ?? null } }))
}

/** Listen for `openModuleSettings`, read strictly. Returns the unlisten. */
export function onOpenModuleSettings(then: (module: string, target: string | null) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const heard = (event: Event) => {
    const { module, target } = ((event as CustomEvent<unknown>).detail ?? {}) as { module?: unknown; target?: unknown }
    if (typeof module !== 'string' || !MODULE_ID.test(module)) return
    then(module, typeof target === 'string' && target.length > 0 && target.length <= 128 ? target : null)
  }
  window.addEventListener(MODULE_OPEN_EVENT, heard)
  return () => window.removeEventListener(MODULE_OPEN_EVENT, heard)
}

/** Listen for `openSettings` (and the shell's bare event, which names no section). Returns the unlisten. */
export function onOpenSettings(then: (section: SettingsSection | null, target: string | null) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const heard = (event: Event) => {
    const link = settingsLinkOf((event as CustomEvent<unknown>).detail)
    then(link.section, link.target)
  }
  window.addEventListener(OPEN_EVENT, heard)
  return () => window.removeEventListener(OPEN_EVENT, heard)
}

const PROJECT_OPEN_EVENT = 'kehikot:open-project-settings'

/** Open one project's settings window — the gear on its row in the projects menu, the open project or another. */
export function openProjectSettings(project: number): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(PROJECT_OPEN_EVENT, { detail: { project } }))
}

/** Listen for `openProjectSettings`, read strictly. Returns the unlisten. */
export function onOpenProjectSettings(then: (project: number) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const heard = (event: Event) => {
    const { project } = ((event as CustomEvent<unknown>).detail ?? {}) as { project?: unknown }
    if (typeof project === 'number' && Number.isSafeInteger(project) && project > 0) then(project)
  }
  window.addEventListener(PROJECT_OPEN_EVENT, heard)
  return () => window.removeEventListener(PROJECT_OPEN_EVENT, heard)
}

const SPACE_OPEN = 'kehikot:open-space-settings'
type SpaceLink = { project: number; layout: number } & ({ path: string[] } | { proposal: string })

export function openSpaceSettings(detail: SpaceLink) {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SPACE_OPEN, { detail }))
}

export function onOpenSpaceSettings(show: (link: SpaceLink) => void) {
  if (typeof window === 'undefined') return () => {}
  const heard = (event: Event) => {
    const link = (event as CustomEvent<SpaceLink>).detail
    if (!Number.isSafeInteger(link?.project) || !Number.isSafeInteger(link?.layout)) return
    if ('proposal' in link) {
      if (typeof link.proposal === 'string' && AGENT_MODULE_ID.test(link.proposal)) show(link)
    } else if (Array.isArray(link.path) && link.path.every(id => typeof id === 'string' && id && !id.includes('/'))) show(link)
  }
  window.addEventListener(SPACE_OPEN, heard)
  return () => window.removeEventListener(SPACE_OPEN, heard)
}

/** A missing layout, project or path must never redirect an edit to the current space. */
export function settingsLayout(
  pinned: { project: number; layout: number; space: string } | null,
  project: number | undefined, layouts: readonly { project: number | null; id: number; name: string }[], tree: readonly SpaceNode[],
) {
  if (!pinned || pinned.project !== project) return null
  const layout = layouts.find(one => one.id === pinned.layout && one.project === project)
  if (!layout) return null
  const node = pinned.space ? spaceOf(tree, pinned.space.split('/'), []) : null
  if (pinned.space && node?.path.map(one => one.id).join('/') !== pinned.space) return null
  return { ...layout, spaceName: node?.path.map(one => one.name || one.id).join(' › ') ?? 'Root' }
}
