import { SPACE_EDIT_SAYS } from 'kehikot-module-protocol'

import { declinedEdit, SPACE_EDIT_METHODS } from '../shared/spaceEditMethods.ts'
import type { Answer } from './conversation.ts'
import { CALL_NOT_MADE } from './reachable.ts'

/**
 * The person's edits of the spaces' map from a module's page (protocol 2.132.0): `spaces.link` and `spaces.parent`,
 * and (2.161.0) `spaces.unqueue`, their cancel of a waiting start — relayed by this page, the half that sees the
 * person's press, only when the call came while their press in the frame
 * was fresh (`pressed`, read on arrival, `pressFreshFor`), and only on `/host/spaces/edit`, which is `PAGE_ONLY`. The
 * server then holds the manifest and makes the edit as the person's (`server/answers/spaceMapRoutes.ts`). A page passes
 * no conversation's token: that is a module's server acting for an agent. Every refusal is the method's `declined`.
 */

export { SPACE_EDIT_METHODS }

/** The method's `declined`, in its own shape. */
export function editDeclined(method: string, why: string): Answer {
  return { ok: true, data: declinedEdit(method, why) }
}

export async function relaySpaceEdit(
  moduleId: string,
  method: string,
  params: unknown,
  pressed: boolean,
  project: number | null,
  post: typeof fetch = fetch,
): Promise<Answer> {
  if (!pressed) return editDeclined(method, SPACE_EDIT_SAYS.noPress)
  if (params && typeof params === 'object' && 'token' in params) return editDeclined(method, SPACE_EDIT_SAYS.pageToken)
  try {
    const response = await post('/host/spaces/edit', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ module: moduleId, project, pressed: true, method, params: params ?? {} }),
    })
    const body = (await response.json()) as Answer
    if (typeof body !== 'object' || body === null || typeof body.ok !== 'boolean') return { ok: false, reason: 'failed', error: "The host's server answered something that is not an answer." }
    return body
  } catch {
    return { ok: false, reason: 'failed', error: CALL_NOT_MADE }
  }
}
