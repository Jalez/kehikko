import { LIMITS, oneLine } from 'kehikot-module-protocol'

import { isLive, type Entry } from '../../../src/shared/inbox.ts'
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

/** Whether an Inbox entry is the run's own: its module, and its conversation by the id its module reported. */
export const isRunEntry = (entry: Entry, row: Pick<StartRow, 'agent' | 'conversation' | 'handle'>): boolean => {
  if (entry.module !== row.agent.module || !entry.session) return false
  const session = entry.session.slice(0, LIMITS.SHOW_ID)
  return [row.conversation, row.handle].some((id) => id !== null && id.slice(0, LIMITS.SHOW_ID) === session)
}

/** What a run is blocked on, by its own live `attention` entry in the Inbox; null when it says no permission prompt. */
export function blockedOf(entries: readonly Entry[], row: Pick<StartRow, 'agent' | 'conversation' | 'handle'>): Blocked | null {
  for (const entry of entries) {
    if (entry.state !== 'attention' || !isLive(entry) || !isRunEntry(entry, row)) continue
    const said = permissionAsked(entry.detail) ?? permissionAsked(entry.question?.text) ?? permissionAsked(entry.label)
    if (said) return said
  }
  return null
}

/** "blocked on a permission prompt: <command>", or the tool when the command is not known, or neither. */
export function blockedSaid(blocked: Blocked): string {
  const what = blocked.command ? `: “${blocked.command.replace(/[“”"⟦⟧]/g, '')}”` : blocked.tool ? ` (to use ${blocked.tool})` : ''
  return `blocked on a permission prompt${what}`
}

/** What a parent can do about a blocked run: nothing itself. */
export const BLOCKED_TODO =
  'Only the person can answer it: they answer the prompt in that conversation (Go to it, in their Inbox), or change the permission mode for runs that spaces start in that agent module’s settings. Starting it again stalls the same way.'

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
