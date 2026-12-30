import { projectPrimarySchema, type ProjectPrimary } from '../shared/projectPrimary.ts'
import { forgetAdoptions } from './adoptClient.ts'
import { kehikkoLinkOf, kehikkoSettingsAnswerSchema, type KehikkoSection, type KehikkoSettingsAnswer, type KehikkoSettingsLink } from '../shared/kehikkoSettings.ts'

/** The page's requests about a kehikko's settings, and opening them. The rules are `kehikkoSettings.ts`. */

/** A kehikko's settings and its agent modules, by its id on this machine. */
export async function fetchKehikkoSettings(kehikko: number, signal?: AbortSignal, space = ''): Promise<KehikkoSettingsAnswer> {
  const response = await fetch(`/host/kehikko-settings?kehikko=${kehikko}&space=${encodeURIComponent(space)}`, { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  return kehikkoSettingsAnswerSchema.parse(await response.json())
}

/** Set or clear an agent role, or put the primary choice off (`later`). */
export async function postKehikkoSettings(kehikko: number, edit: { primary: string | null } | { secondary: string | null } | { tertiary: string | null } | { later: true }, space = ''): Promise<KehikkoSettingsAnswer> {
  const response = await fetch('/host/kehikko-settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kehikko, space, ...edit }) })
  /* The primary agent is who an Inbox item's offer names. */
  forgetAdoptions()
  if (!response.ok) throw new Error(await reason(response))
  const answer = kehikkoSettingsAnswerSchema.parse(await response.json())
  for (const listener of changed) listener(kehikko, answer, space)
  return answer
}

/** Who hears a kehikko's settings change on this page: what its modules are told of its agent follows the primary. */
const changed = new Set<(kehikko: number, answer: KehikkoSettingsAnswer, space: string) => void>()

/** Hear each change of a kehikko's settings made on this page; returns the way to stop. */
export function onKehikkoSettingsChanged(listener: (kehikko: number, answer: KehikkoSettingsAnswer, space: string) => void): () => void {
  changed.add(listener)
  return () => void changed.delete(listener)
}

async function reason(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null
  if (body && typeof body.error === 'string') return body.error
  return `Kehikot answered with error ${response.status}`
}

const OPEN = 'kehikot:open-kehikko-settings'

/** Open Kehikko settings: at one section, one control in it, for one kehikko (the open one when not named). */
export function openKehikkoSettings(section?: KehikkoSection, target?: string, kehikko?: number, proposal?: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(OPEN, { detail: { proposal, section: section ?? null, target: target ?? null, kehikko: kehikko ?? null } }))
}

export function onOpenKehikkoSettings(then: (link: KehikkoSettingsLink) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const heard = (event: Event) => then(kehikkoLinkOf((event as CustomEvent<unknown>).detail))
  window.addEventListener(OPEN, heard)
  return () => window.removeEventListener(OPEN, heard)
}

export async function projectPrimaryRequest(kehikko: number, project: number, target: string | null, preview?: ProjectPrimary) {
  const apply = preview && JSON.stringify([preview.project, preview.target, preview.rows])
  const response = await fetch('/host/kehikko-settings', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kehikko, projectPrimary: { project, target, apply } }),
  })
  if (!response.ok) throw new Error(await reason(response))
  const result = projectPrimarySchema.parse(await response.json())
  if (result.applied.length) forgetAdoptions()
  for (const { id, answer, space } of result.applied) for (const listener of changed) listener(id, answer, space ?? '')
  return result
}
