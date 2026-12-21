import { methodParams, objectiveStatus } from 'kehikot-module-protocol'
interface Frame {
  project(): number | null
  place?(): { kehikko: string | null } | null
  stands?(): { projectId: string | null; epic: string | null; parts: string[]; space?: string[] } | null
}
import type { Answer } from './conversation.ts'

/** Only the host frame supplies the holder, place and fresh press. */
export async function objectiveDoor(
  module: string,
  method: 'objective.status' | 'objective.control',
  raw: unknown,
  canvas: Frame,
  allowed: boolean,
  pressed: boolean,
): Promise<Answer> {
  const failed: Answer = { ok: false, reason: 'failed', error: 'Use the checklist controls in the current space.' }
  const stands = canvas.stands?.()
  const place = canvas.place?.()
  if (!allowed || !stands?.projectId || !place?.kehikko || (method === 'objective.control' && !pressed)) return failed
  const parsed = methodParams[method].safeParse(raw)
  if (!parsed.success || (!stands.space && stands.parts.length > 1)) return failed
  const space = stands.space ?? (stands.epic ? [stands.epic, ...stands.parts] : [])
  try {
    const response = await fetch('/host/objective', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        module,
        project: canvas.project(),
        uid: stands.projectId,
        space,
        kehikko: place.kehikko,
        pressed,
        control: method === 'objective.control' ? parsed.data : undefined,
      }),
    })
    return response.ok ? { ok: true, data: objectiveStatus.parse(await response.json()) } : failed
  } catch {
    return failed
  }
}
