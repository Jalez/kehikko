import { SPACE_PRESSED_METHODS, spacesLinkResult, spacesParentResult, spacesUnqueueResult, type SpacePressedMethod } from 'kehikot-module-protocol'

/**
 * The person's edits of the spaces from a module's page, relayed on their fresh press (`src/host/spaceEdits.ts`,
 * `server/answers/spaceMapRoutes.ts`): `spaces.link` (2.132.0), `spaces.parent` (2.132.0) and `spaces.unqueue`
 * (2.161.0). One list and one `declined` per method, shared by the page and the server, so a refusal reads the same
 * whichever half gives it.
 */
export const SPACE_EDIT_METHODS: ReadonlySet<string> = new Set(['spaces.link', 'spaces.parent', 'spaces.unqueue'])

/** The method's `declined`, in its own shape. */
export function declinedEdit(method: string, why: string): unknown {
  if (method === 'spaces.link') return spacesLinkResult.parse({ outcome: 'declined', why })
  if (method === 'spaces.parent') return spacesParentResult.parse({ outcome: 'declined', why })
  return spacesUnqueueResult.parse({ outcome: 'declined', why })
}

/** Whether a method is one only a page asks, on the person's press (`SPACE_PRESSED_METHODS`): never for a module's server. */
export const pressedOnly = (method: unknown): method is SpacePressedMethod => typeof method === 'string' && (SPACE_PRESSED_METHODS as readonly string[]).includes(method)
