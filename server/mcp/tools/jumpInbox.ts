import { goesToConversation, isPermissionPrompt } from '../../../src/shared/conversationPrompt.ts'
import { isHostQuestion } from '../../../src/shared/hostIds.ts'
import { isOpen, needsPerson, type Entry } from '../../../src/shared/inbox.ts'
import { inboxLineIn } from '../../../src/shared/inboxLine.ts'
import { paceRefusal } from '../../../src/shared/jump.ts'
import { spaceOfPlace } from '../../../src/shared/spaces.ts'
import { listCanvases } from '../../projects/canvases.ts'
import type { Door } from '../door.ts'

/**
 * `jump` with `inbox: { module, id }` (Jalez/kehikko#743): the person taken to one of Kehikot's own Inbox lines — one
 * that asks them (Move it, Clear them, Reopen…) or offers Undo — with its buttons shown and lit. The press stays the
 * person's: nothing is answered here, and an agent's press of such a line does not exist. The view does not move:
 * the page opens its Inbox (the container on the kehikko, or the bar's) at the line, and closing it is going back.
 * Paced as every jump is.
 *
 * A module's question in a conversation — a program's permission prompt, a decision — is gone to as Go to it goes: its
 * space and kehikko, that conversation put on screen, landed on the question, with Go back. A jump to the space alone
 * opens on whichever conversation that space shows, which may be another one; `waitingThere` says so in its answer.
 */

export const INBOX_JUMP_PROPERTY = {
  inbox: {
    type: 'object',
    description:
      'An Inbox line that waits for the person. A conversation’s question or permission prompt (its module and id, as read_inbox names them): '
      + 'goes to that conversation, at the question, as Go to it does — use it, not space, to take them to a run that waits for them. Or one of Kehikot’s own lines that waits for their press — { module, id } as move_to_tree, propose_clearing '
      + 'or read_inbox name it (e.g. { module: "kehikko.tree", id: "move-to-tree" }). Opens their Inbox at that line with its '
      + 'buttons lit; only they press them. Not with the other targets.',
    properties: { module: { type: 'string' }, id: { type: 'string' } },
    required: ['module', 'id'],
  },
} as const

export const INBOX_JUMP_SAYS = {
  shape: 'inbox is { module, id }: a conversation’s question as read_inbox names it, or one of Kehikot’s own lines, as move_to_tree, propose_clearing or read_inbox name it (e.g. { module: "kehikko.tree", id: "move-to-tree" }). Nothing moved.',
  alone: 'inbox goes to an Inbox line, and the other targets (project, kehikko, space, step) go to a place: name one or the other. Nothing moved.',
  none: 'There is no open line by that module and id in the project on screen (read_inbox lists them). Nothing moved.',
  notHost: 'That line is neither a conversation’s question nor one of Kehikot’s own that waits for the person’s press; for any other item, Go to it on its row takes them there. Nothing moved.',
} as const

/** The jump to an Inbox line, asked of the page on screen; its answer in words. */
export async function jumpToInboxLine(args: Record<string, unknown>, door: Door): Promise<{ text: string; failed: boolean }> {
  const line = inboxLineIn(args.inbox)
  if (!line) return { text: INBOX_JUMP_SAYS.shape, failed: true }
  if (['project', 'kehikko', 'space', 'epic', 'parts', 'step'].some((key) => args[key] !== undefined && args[key] !== null)) return { text: INBOX_JUMP_SAYS.alone, failed: true }
  const which = door.which()
  if (!which.ok) return { text: `${which.why} jump opens the Inbox of the page on screen. Nothing moved.`, failed: true }
  const screen = listCanvases(door.db).find((c) => c.id === which.id)
  if (!screen || screen.project === null) return { text: 'The page on screen has no kehikko in a project open. Nothing moved.', failed: true }
  const entry = door.inbox?.entry(screen.project, line.module, line.id) ?? null
  if (!entry || !isOpen(entry)) return { text: INBOX_JUMP_SAYS.none, failed: true }
  const conversation = goesToConversation(entry)
  if (!conversation && !isHostQuestion(entry, 'answer') && !isHostQuestion(entry, 'undo')) return { text: INBOX_JUMP_SAYS.notHost, failed: true }
  const jumps = door.jumps ?? new Map<number, number>()
  const now = door.now ? door.now() : Date.now()
  const tooSoon = paceRefusal(jumps.get(0), now)
  if (tooSoon) return { text: tooSoon, failed: true }
  if (!door.headers?.jump) return { text: 'This host does not jump the view. Nothing moved.', failed: true }
  const came = await door.headers.jump(screen.id, { inbox: { ...line, project: screen.project } })
  if (!came) return { text: 'The page on screen is not listening right now. If Kehikot is in front of the person, try again in a moment.', failed: true }
  if (came.held) return { text: came.why, failed: false }
  if (!came.ok) return { text: `Nothing moved: ${came.why}`, failed: true }
  jumps.set(0, now)
  ;(door.log ?? ((said: string) => console.info(said)))(`jump: an agent ${conversation ? 'went to the conversation that asks' : 'opened the Inbox at'} ${line.module}/${line.id}`)
  if (conversation) return { text: conversationSaid(entry), failed: false }
  return {
    text: `Opened the person’s Inbox at the line “${entry.label}”, its buttons lit. Only they press them; tell them it is there. Their view did not move: closing the Inbox is going back.`,
    failed: false,
  }
}

/** What the agent is told once the page went to a conversation's question: the page says itself when its module could not open it. */
const conversationSaid = (entry: Entry): string =>
  `Took the person to the conversation “${entry.label}”, which ${isPermissionPrompt(entry) ? 'is stopped at its program’s permission prompt' : 'asks them something'}: “${entry.question!.text}”. `
  + 'Only they answer it, there; a message from you does not. If its module cannot open it, the page tells them why. Go back on the page undoes the move. No data and no arrangement changed.'

/** How many of a space's waiting conversations a jump's answer names. */
const WAITING_MOST = 5

/**
 * The conversations placed in the space a jump went to that wait for the person, for the jump's answer: the space opens
 * on one conversation, and the one that waits may be another. A permission prompt is named for as long as its module
 * says it, answered mark or not. Empty when none waits there.
 */
export function waitingThere(entries: readonly Entry[], at: readonly string[]): string {
  const waits = entries.filter((one) => isOpen(one) && goesToConversation(one) && (needsPerson(one) || isPermissionPrompt(one)) && spaceOfPlace(one.place)?.join('/') === at.join('/'))
  if (!waits.length) return ''
  const named = waits.slice(0, WAITING_MOST).map((one) => `“${one.label}” (${one.question!.text}): inbox: { module: "${one.module}", id: "${one.id}" }`)
  return (
    ` ${waits.length === 1 ? 'A conversation' : `${waits.length} conversations`} there ${waits.length === 1 ? 'waits' : 'wait'} for the person, and the space may have opened on another one. jump with inbox goes to it: `
    + `${named.join('; ')}${waits.length > WAITING_MOST ? `; and ${waits.length - WAITING_MOST} more (read_inbox)` : ''}.`
  )
}
