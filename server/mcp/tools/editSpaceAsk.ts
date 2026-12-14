/**
 * Whether an edit_space call names an edit at all, before anything reads one. A call with none answers in words that
 * say what to pass, and that a client holding an older list of this door's tools may have dropped the one it was given
 * (a session kept the list from before `describe` for hours and sent calls without it). An edit named with a value that
 * is not an object is refused the same way, never thrown on: a thrown "edit is not an Object" told the agent nothing.
 */

/** The edits edit_space takes, each an object. */
const EDITS = ['create', 'rename', 'describe', 'move', 'remove', 'sections', 'swap', 'addParent', 'removeParent', 'rehome'] as const

export const EDIT_SPACE_ASK_SAYS = {
  none: 'No edit given (create, rename, describe, move or remove). If you passed one, your client holds an older list of this door’s tools: reconnect it.',
  notObject: (key: string) => `nothing was changed — ${key} is an object, as edit_space’s schema says. If you passed one, your client holds an older list of this door’s tools: reconnect it.`,
} as const

const given = (value: unknown): boolean => value !== undefined && value !== null

/** Why an edit_space call names no edit it can read, in words; null when it names at least one, each an object. */
export function editAskRefusal(args: Record<string, unknown>): string | null {
  const named = EDITS.filter((key) => given(args[key]))
  if (!named.length) return EDIT_SPACE_ASK_SAYS.none
  const bad = named.find((key) => typeof args[key] !== 'object' || Array.isArray(args[key]))
  return bad ? EDIT_SPACE_ASK_SAYS.notObject(bad) : null
}
