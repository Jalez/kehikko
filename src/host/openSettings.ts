import { OPEN_EVENT, settingsLinkOf, type SettingsLink, type SettingsSection } from '../shared/agentSettings.ts'

/** Opening the Settings dialog from anywhere on the page, and the chord that does. What is in it is `agentSettings.ts`. */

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

/** Open the Settings dialog, wherever it is mounted; at one section when named, and at one control in it when `target` is. */
export function openSettings(section?: SettingsSection, target?: string): void {
  if (typeof window === 'undefined') return
  const detail = target ? { section: section ?? null, target } : (section ?? null)
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail }))
}

/**
 * Open Settings at one module's own page (Settings › Modules › <name>): from its row in the modules
 * menu, and from a line that says a choice is that module's. At one of its settings when `target` is.
 */
export function openModuleSettings(module: string, target?: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { section: null, target: target ?? null, module } }))
}

/** Listen for `openSettings` (and the shell's bare event, which names no section). Returns the unlisten. */
export function onOpenSettings(then: (section: SettingsSection | null, target: string | null, link: SettingsLink) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const heard = (event: Event) => {
    const link = settingsLinkOf((event as CustomEvent<unknown>).detail)
    then(link.section, link.target, link)
  }
  window.addEventListener(OPEN_EVENT, heard)
  return () => window.removeEventListener(OPEN_EVENT, heard)
}
