import { forgetAdoptions } from './adoptClient.ts'
import { kehikkoLinkOf, kehikkoSettingsAnswerSchema, type KehikkoSection, type KehikkoSettingsAnswer, type KehikkoSettingsLink } from '../shared/kehikkoSettings.ts'

/** The page's requests about a kehikko's settings, and opening them. The rules are `kehikkoSettings.ts`. */

/** A kehikko's settings and its agent modules, by its id on this machine. */
export async function fetchKehikkoSettings(kehikko: number, signal?: AbortSignal): Promise<KehikkoSettingsAnswer> {
  const response = await fetch(`/host/kehikko-settings?kehikko=${kehikko}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  return kehikkoSettingsAnswerSchema.parse(await response.json())
}

/** Choose the primary (a module id), clear it (null), or put the choice off (`later`). */
export async function postKehikkoSettings(kehikko: number, edit: { primary: string | null } | { later: true }): Promise<KehikkoSettingsAnswer> {
  const response = await fetch('/host/kehikko-settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kehikko, ...edit }) })
  /* The primary agent is who an Inbox item's offer names. */
  forgetAdoptions()
  if (!response.ok) throw new Error(await reason(response))
  return kehikkoSettingsAnswerSchema.parse(await response.json())
}

async function reason(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null
  if (body && typeof body.error === 'string') return body.error
  return `Kehikot answered with error ${response.status}`
}

const OPEN = 'kehikot:open-kehikko-settings'

/** Open Kehikko settings: at one section, one control in it, for one kehikko (the open one when not named). */
export function openKehikkoSettings(section?: KehikkoSection, target?: string, kehikko?: number): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(OPEN, { detail: { section: section ?? null, target: target ?? null, kehikko: kehikko ?? null } }))
}

export function onOpenKehikkoSettings(then: (link: KehikkoSettingsLink) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const heard = (event: Event) => then(kehikkoLinkOf((event as CustomEvent<unknown>).detail))
  window.addEventListener(OPEN, heard)
  return () => window.removeEventListener(OPEN, heard)
}
