import { oneLine } from 'kehikot-module-protocol'

import { isHostEntry } from './hostIds.ts'
import { needsPerson, threadOf, type Entry, type EntryAnswer } from './inbox.ts'

/**
 * What a conversation waits on the person for, read from its module's own Inbox entry: whether Go to it takes the
 * person there, and whether it is a program's permission prompt. Shared by the page (Go to it) and the server (what a
 * message may answer, what `jump` goes to, what a blocked run is said to wait on). Pure.
 */

/** Whether an entry is a module's question that Go to it takes the person to: asked, in a conversation, not the host's. */
export const goesToConversation = (entry: Entry): boolean =>
  entry.state === 'attention' && entry.question !== undefined && threadOf(entry) !== null && !isHostEntry(entry)

// A stale-navigation check shared by the door and the page. It grants no authority.
export function promptRevision(entry: Entry): string {
  const text = JSON.stringify([entry.module, entry.session, entry.id, entry.entered, entry.question ?? entry.detail ?? entry.label])
  let hash = 0xcbf29ce484222325n
  for (let i = 0; i < text.length; i++) hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(i))) * 0x100000001b3n)
  return hash.toString(16)
}

export const currentPrompt = (entry: Entry, revision: string): boolean =>
  needsPerson(entry) && goesToConversation(entry) && promptRevision(entry) === revision

/** What a run is blocked on: the tool its program asked to use, and the command or path when the module said it. */
export interface Blocked {
  tool: string | null
  command: string | null
}

/** The most of a command said back: one line, so a long one does not crowd out the rest of a wake. */
export const BLOCKED_COMMAND_MOST = 160

/* The kit's words ("waiting for your permission to use <tool>[: <command>]"), and the older "permission" ones a module may say. */
const PERMISSION = /waiting for (?:your |the person[’']s )?permission(?: to (?:use|run) ([^:·]+?))?(?::\s*([^·]+?))?\s*(?:·|$)/i

/** What a run's words say it is blocked on, or null when they name no permission prompt. */
export function permissionAsked(text: string | null | undefined): Blocked | null {
  const found = PERMISSION.exec(oneLine(text ?? '', 2_000))
  if (!found) return null
  const tool = oneLine(found[1] ?? '', 60) || null
  const command = oneLine(found[2] ?? '', BLOCKED_COMMAND_MOST) || null
  return { tool, command }
}

/**
 * Whether a module's question is its program's permission prompt. The program takes Yes or No at that prompt and
 * nothing else, so a message to the conversation never answers it, whoever sends it: only the person does, there.
 */
export const isPermissionPrompt = (entry: Pick<Entry, 'question'>): boolean => promptWords(entry.question?.text)

/** The kit's words for a program's permission prompt, whole from their start: an agent's own question that only speaks of a permission is not one. */
export const promptWords = (text: string | null | undefined): boolean => /^waiting for your permission to use \S/i.test(oneLine(text ?? '', 200))

/** Who answered an entry's question, as an agent reads it: the person, a space's conversation for them, or a message another conversation sent, which may not settle it. */
export const answeredBySaid = (answer: Pick<EntryAnswer, 'by' | 'space'>): string =>
  answer.by === 'space' ? `${answer.space ? `${answer.space}’s conversation` : 'the space above’s conversation'} answered it for the person`
  : answer.by === 'session' ? `${answer.space || 'another conversation'} sent it an answer; the person has not answered it` : 'the person answered it'
