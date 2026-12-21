import type { SettingsOrder } from '../shared/settingsJump.ts'
import { openKehikkoSettings } from './kehikkoSettingsClient.ts'
import { openSettings } from './openSettings.ts'

/** A held jump may reach the page after the person has switched projects. */
export function showSettingsOrder(
  { section, target, project }: SettingsOrder['settings'],
  current: number | null,
  open: { id: number } | null,
  canvases: readonly { id: number; project: number | null }[],
  show = openKehikkoSettings,
) {
  if (section !== 'kehikko-agents') openSettings(section, target)
  else {
    const canvas = canvases.find(one => one.id === open?.id)
    if (!canvas || canvas.project !== project || current !== project) return { ok: false as const, why: 'The open project changed.' }
    show('agents', 'project-primary', canvas.id, target)
  }
  return { ok: true as const, why: '' }
}
