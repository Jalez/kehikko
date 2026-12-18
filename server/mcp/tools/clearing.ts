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
      'Propose to the person that items in their Inbox be cleared — for anything your own conversation did not raise '
      + '(those, close_my_items closes). It clears NOTHING: Kehikot files ONE item of its own in the person’s Inbox, '
      + `"<agent> proposes clearing N items", naming your conversation, listing them and quoting your why; the person `
      + 'presses Clear them or Keep them, or dismisses it. Only items still as you proposed them are cleared; one that needs '
      + 'the person again by then is left, and they are told. They can undo it. Your conversation comes only from its place '
      + `token. ids: 1 to ${CLEARING_LIMITS.IDS} keys as read_inbox prints them ("<module>/<item id>"), all in this `
      + 'conversation’s project — tracker notices (kehikko.trackers) included; a key that names nothing, an item that is closed or put away, or another of Kehikot’s own items refuses '
      + `the whole call in words. why: one sentence, at most ${CLEARING_LIMITS.WHY} characters, shown as plain text. One open `
      + `proposal per conversation: while it is open, a call adds its items to it (up to ${CLEARING_LIMITS.IDS} in all) and the `
      + `person is asked again. At most ${CLEARING_LIMITS.PER_HOUR} new proposals per project an hour. `
      + 'The person’s one press is the decision: do NOT list the batch and ask them to approve it in your conversation first '
      + '(a yes there clears nothing, and they would decide twice). Propose; Kehikot opens their Inbox at the proposal, its '
      + 'buttons lit, when they are looking at this project; then tell them it is there. You are told what they pressed.',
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
