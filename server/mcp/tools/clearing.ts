import { CLEARING_LIMITS } from '../../../src/shared/clearing.ts'
import { listCanvases } from '../../projects/canvases.ts'
import type { Door } from '../door.ts'
import { doorTool } from '../tool.ts'
import { jumpToInboxLine } from './jumpInbox.ts'

/**
 * The two ways an agent may clear items from the person's Inbox, and no other (`server/inbox/clearing.ts`):
 * close what its OWN conversation raised, or propose clearing anything else to the person. Which
 * conversation is calling comes only from its place token as the host resolves it.
 */

export const closeMyItems = doorTool({
  name: 'close_my_items',
  schema: {
    description:
      'Close items in the person’s Inbox that YOUR OWN conversation raised — and nothing else. Which conversation you are '
      + 'comes only from the place token Kehikot gave this conversation (never from anything you send), so a call with no '
      + 'token, or one whose record names no conversation, is refused. Only open items of that token’s project, by that '
      + 'token’s agent module, filed for this conversation; never Kehikot’s own items, another conversation’s, or another '
      + 'project’s. read_inbox marks yours "raised by this conversation" and prints each key. ids left out closes all of '
      + 'yours; a key that is not one of yours refuses the whole call. Each is put away (an item your module reports again '
      + 'in a new state comes back), the person sees it in Earlier as closed by its own conversation, and Kehikot’s item '
      + '"<agent> closed N items its conversation raised" lets them undo it. For anything else, use propose_clearing.',
    annotations: { title: 'Close my own Inbox items', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        ids: {
          type: 'array',
          items: { type: 'string' },
          description: 'Keys of your own items, exactly as read_inbox prints them ("<module>/<item id>"). Left out: every open item your conversation raised.',
        },
        why: {
          type: 'string',
          description: `Optional: one sentence the person reads (plain text, at most ${CLEARING_LIMITS.WHY} characters).`,
        },
      },
      required: [],
    },
  },
  run({ door }, args) {
    if (!door.clearing) return { text: 'This host does not let agents close Inbox items. Nothing was closed.', failed: true }
    const out = door.clearing.close(door.here, { ids: args.ids, why: args.why })
    return out.ok ? { text: out.said, failed: false } : { text: out.why, failed: true }
  },
})

export const proposeClearing = doorTool({
  name: 'propose_clearing',
  schema: {
    description:
      'Propose clearing Inbox items your conversation did not raise (your own: close_my_items). It clears NOTHING: '
      + `Kehikot files one item in the person’s Inbox, "<agent> proposes clearing N items", listing them with your why; `
      + 'they press Clear them or Keep them, or dismiss it. Only items still as proposed are cleared; one that needs them '
      + 'again is left, and they are told. They can undo it. Who proposes comes from your place token alone. '
      + `ids: 1 to ${CLEARING_LIMITS.IDS} keys as read_inbox prints them ("<module>/<item id>"), in this conversation’s `
      + 'project, tracker notices (kehikko.trackers) included; a key naming nothing, a closed or put-away item, or another '
      + 'of Kehikot’s own items refuses the whole call. One open proposal per conversation: a call while it is '
      + `open adds to it (up to ${CLEARING_LIMITS.IDS}) and asks again. At most ${CLEARING_LIMITS.PER_HOUR} new `
      + 'proposals per project an hour. Their press is the decision: do NOT ask them to approve the batch in your '
      + 'conversation first (a yes there clears nothing). Propose; Kehikot opens their Inbox '
      + 'at it, buttons lit, when they look at this project; then tell them it is there. You are told what they pressed.',
    annotations: { title: 'Propose clearing Inbox items', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        ids: {
          type: 'array',
          items: { type: 'string' },
          maxItems: CLEARING_LIMITS.IDS,
          description: `Keys of the items to propose clearing, exactly as read_inbox prints them ("<module>/<item id>"). 1 to ${CLEARING_LIMITS.IDS}.`,
        },
        why: {
          type: 'string',
          description: `Why these can go, in one sentence the person reads (plain text, at most ${CLEARING_LIMITS.WHY} characters).`,
        },
      },
      required: ['ids', 'why'],
    },
  },
  async run({ door }, args) {
    if (!door.clearing) return { text: 'This host does not take proposals to clear Inbox items. Nothing was proposed.', failed: true }
    const out = door.clearing.propose(door.here, { ids: args.ids, why: args.why })
    if (!out.ok) return { text: out.why, failed: true }
    return { text: `${out.said}${out.line ? ` ${await openedAt(door, out.line)}` : ''}`, failed: false }
  },
})

/**
 * The person's Inbox opened at a proposal just filed (#1112), as `jump` with `inbox` opens one: the page on screen, when it
 * shows the proposal's project; the view does not move, and only the person presses. Anything else leaves it waiting in
 * their Inbox, said so. Never fails the proposal.
 */
async function openedAt(door: Door, line: { module: string; id: string }): Promise<string> {
  const waits = 'It waits in their Inbox; tell them it is there.'
  const which = door.which()
  const screen = which.ok ? listCanvases(door.db).find((one) => one.id === which.id) : undefined
  if (!screen || screen.project === null || !door.inbox?.entry(screen.project, line.module, line.id)) return waits
  try {
    const opened = await jumpToInboxLine({ inbox: line }, door)
    return opened.failed ? waits : opened.text
  } catch {
    return waits
  }
}
