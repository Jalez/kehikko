/**
 * Where one of Kehikot's own Inbox lines is, and its button, in the words an agent tells the person (Jalez/kehikko#743).
 * Some acts are the person's alone — Move it, Clear them — and no agent presses them. What an agent can do is say
 * exactly where the button is, and take the person to it: `jump` with `inbox: { module, id }` opens the Inbox at that
 * line with its buttons shown and lit (the Inbox module's `next`, `src/app/inboxGo.ts`). Shared by the door's words
 * and the page. Pure.
 */

/** One of the host's own lines, by its list and id, as `jump`'s `inbox` names it. */
export interface InboxLine {
  prompt?: string
  module: string
  id: string
}

const LINE_ID = /^[A-Za-z0-9:._-]{1,80}$/
const LIST = /^[a-z0-9][a-z0-9._-]{0,63}$/

/** `inbox` as an agent gave it, or null when it is not one. */
export function inboxLineIn(raw: unknown): InboxLine | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const said = raw as Record<string, unknown>
  if (typeof said.module !== 'string' || !LIST.test(said.module)) return null
  if (typeof said.id !== 'string' || !LINE_ID.test(said.id)) return null
  if (said.prompt !== undefined && (typeof said.prompt !== 'string' || !/^[0-9a-f]{1,16}$/.test(said.prompt))) return null
  return { module: said.module, id: said.id, ...(typeof said.prompt === 'string' ? { prompt: said.prompt } : {}) }
}

/** Where the line and its button are, and how an agent takes the person there. */
export function buttonWhere(line: InboxLine, label: string, control: string): string {
  return (
    `It is in the person’s Inbox — the Inbox container on their kehikko, or the Inbox count in the bar when none is placed: `
    + `the line “${label}”, its button “${control}”. Only the person presses it. `
    + `jump with inbox: { module: "${line.module}", id: "${line.id}" } takes them straight to that line with its buttons lit, if they want to be taken there.`
  )
}

/** What a jump order carries to open the Inbox at a line: the line, and the project it is in. */
export interface InboxOrder {
  inbox: InboxLine & { project: number }
}

/** `inbox` off a jump order, spread into the order the page reads; nothing when it is not one. */
export function inboxOrderIn(raw: unknown): Partial<InboxOrder> {
  const line = inboxLineIn(raw)
  const project = raw && typeof raw === 'object' ? (raw as { project?: unknown }).project : undefined
  return line && typeof project === 'number' && Number.isInteger(project) && project > 0 ? { inbox: { ...line, project } } : {}
}
