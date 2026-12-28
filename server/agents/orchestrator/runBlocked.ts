import { LIMITS } from 'kehikot-module-protocol'

import { permissionAsked, promptRevision, type Blocked } from '../../../src/shared/conversationPrompt.ts'
import { inboxLineIn } from '../../../src/shared/inboxLine.ts'
import { needsPerson, type Entry } from '../../../src/shared/inbox.ts'
import type { StartRow } from '../agentStarts.ts'

/**
 * A run a parent started that waits on a permission prompt (#742). Its agent module reports the prompt to the Inbox as
 * the run's own `attention` entry, in the agent kit's words (`waitingWords`: "waiting for your permission to use Bash:
 * git fetch …", Jalez/kehikko-claude#154 and the other agent modules after it). Read from that entry, never guessed:
 * a module that cannot tell ("can't tell what it's waiting for") is no permission prompt here.
 *
 * What it is used for: the wake and `read_orchestration` say "blocked on a permission prompt: <command>" instead of
 * "stalled", and a parent's restart of the same brief while the last one is blocked is refused (`restartRefusal.ts`).
 * Pure, so the watcher, the door and the tests read it the same way.
 */

export { BLOCKED_COMMAND_MOST, permissionAsked, type Blocked } from '../../../src/shared/conversationPrompt.ts'

type RunIdentity = Pick<StartRow, 'conversation' | 'handle'> & { agent: Pick<StartRow['agent'], 'module'> }

/** Whether an Inbox entry is the run's own: its module, and its conversation by the id its module reported. */
export const isRunEntry = (entry: Entry, row: RunIdentity): boolean => {
  if (entry.module !== row.agent.module || !entry.session) return false
  const session = entry.session.slice(0, LIMITS.SHOW_ID)
  return [row.conversation, row.handle].some((id) => id !== null && id.slice(0, LIMITS.SHOW_ID) === session)
}

/** What a run is blocked on, by its own live `attention` entry in the Inbox; null when it says no permission prompt. */
export interface Prompt extends Blocked {
  session: string
  revision: string
  request?: string
  inbox: ReturnType<typeof inboxLineIn>
}

export function blockedOf(entries: readonly Entry[], row: RunIdentity): Prompt | null {
  let latest = -Infinity
  let prompt: Prompt | null = null
  for (const entry of entries) {
    if (!entry.session || entry.closed !== null || entry.entered < latest || !isRunEntry(entry, row)) continue
    if (entry.state === 'working' || entry.state === 'done') {
      if (entry.entered > latest) prompt = null
      latest = entry.entered
      continue
    }
    const words = [entry.question?.text, entry.detail, entry.label].find(text => permissionAsked(text))
    const said = permissionAsked(words)
    if (said) {
      latest = entry.entered
      if (!needsPerson(entry)) {
        prompt = null
        continue
      }
      // Identify the full request, even when two commands have the same abbreviated preview.
      const revision = promptRevision(entry)
      const line = entry.question && inboxLineIn(entry)
      // A repeated snapshot may advance entered. Only navigation needs that revision.
      const request = promptRevision({ ...entry, entered: 0 })
      prompt = { ...said, request, session: entry.session, revision, inbox: line ? { ...line, prompt: revision } : null }
    }
  }
  return prompt
}

/** "blocked on a permission prompt: <command>", or the tool when the command is not known, or neither. */
export function blockedSaid(blocked: Blocked & Partial<Prompt>): string {
  const what = blocked.command ? `: “${blocked.command.replace(/[“”"⟦⟧]/g, '')}”` : blocked.tool ? ` (to use ${blocked.tool})` : ''
  const source = blocked.session ? ` in session ${JSON.stringify(blocked.session)}` : ''
  const go = blocked.inbox ? `. If asked, jump with inbox: ${JSON.stringify(blocked.inbox)}` : ''
  return `blocked on a permission prompt${what}${source}${go}`
}

/** What a parent can do about a blocked run: nothing itself. */
export const BLOCKED_TODO =
  'Only the person can answer it in the original conversation (Go to it in their Inbox). Never recreate it with needs-decision or relay approval. It covers only the operation shown there.'

/** Beside it in `read_orchestration`, which is asked for; a wake stays short. */
export const BLOCKED_GO =
  'No message answers it. Keep the full inbox target including prompt. If it changed, check again.'

/* The protocol's digest line for a run that waits for the person's permission (`parentDigest`, `WAITS_WORDS.permission`). */
const DIGEST_PERMISSION = /^(- the run (\S+) in .*?) waits for the person’s permission, which you cannot give; said once\.$/

/**
 * A wake's digest with each run that waits for a permission said as blocked on its prompt, with the command when its
 * module said it (`blocked`, by start id). Every other line is as the protocol said it.
 */
export function withBlocked(body: string, blocked: (start: string) => Blocked | null): string {
  return body
    .split('\n')
    .map((line) => {
      const found = DIGEST_PERMISSION.exec(line)
      if (!found) return line
      const said = blocked(found[2]!) ?? { tool: null, command: null }
      return `${found[1]} is ${blockedSaid(said)}; said once. ${BLOCKED_TODO}`
    })
    .join('\n')
}
