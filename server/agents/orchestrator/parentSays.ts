import { SUB_SPACE_DRIVEN } from '../../../src/shared/subSpaceRule.ts'
import { ORCHESTRATION } from 'kehikot-module-protocol'

import { BY_KEY, HERE_COMMAND } from '../../messages/placeRecovery.ts'
import { SUB_SPACES_WORDS } from '../../../src/shared/orchestrator.ts'

/**
 * What the parent tools say when they refuse (`Orchestration` in orchestration.ts), in one place so every tool,
 * `my_place` and the tests read the same words.
 */

/** Why a conversation that placed itself, or that Kehikot placed by itself, is no parent: one sentence, said by the tools and by my_place. */
export const NOT_PLACED = 'A place a conversation named itself with set_my_place, or one Kehikot set by itself when it had none, gives no parent powers and no parent wakes.'

/** The space header's control that lets a space's conversation run its sub-spaces again (`SUB_SPACES_WORDS.start`). */
const START_SUB_SPACES = SUB_SPACES_WORDS.start

export const PARENT_SAYS = {
  noSubSpaces: (tool: string, name: string) => `${tool} is for a conversation in a space with sub-spaces, over its own sub-spaces. ${name} has none. Ask its parent space’s conversation with send_message, or the person.`,
  named: (tool: string) =>
    `${tool} is for a conversation the person or a parent space placed in a space. ${NOT_PLACED} ${BY_KEY(tool)} `
    + `If it has no key, the person places it: they type ${HERE_COMMAND} in this conversation, which gives it one. Otherwise ask that space’s conversation with send_message, or the person.`,
  off: (name: string) =>
    `The person switched off ${name}’s running of its sub-spaces: this conversation is an ordinary one, and its sub-spaces work with the person directly. Nothing was done. `
    + `The person turns it on again with “${START_SUB_SPACES}” in ${name}’s header.`,
  stopped: (name: string) => `The person stopped ${name}’s running of its sub-spaces. Nothing it or what it started asks is done until they resume it with “${START_SUB_SPACES}” in ${name}’s header.`,
  never: 'The person said agents may not start agents (Settings › Conversations). Nothing was started.',
  notUnder: (target: string, own: string) => `${target} is not under ${own}: a space’s conversation starts, links and watches only below it. Ask ${target}’s parent space’s conversation, or the person.`,
  queueFull: `Nothing was started, and the queue is full: at most ${ORCHESTRATION.QUEUED} starts wait for a limit. Wait for one to start, or the person.`,
  noAnswerBack: 'An answer cannot be taken back.',
  heldLink: 'The person stopped the space that started this work, and a link between spaces is a change: nothing it started asks is done until they resume it. Nothing was linked.',
} as const

/** What my_place says under a space's sub-spaces: it delegates (the person's decision; the protocol's `delegateLine`). */
export const DELEGATE_SAYS =
  SUB_SPACE_DRIVEN
  + ' Delegate: work that fits one of these sub-spaces goes to its conversation (start_in_space, or send_message to a live one) with a brief for just that task, rather than being done here or by your own subagents; when none fits and the work is substantial, create one with edit_space and start it there; do small glue yourself. Each reports back to you.'
