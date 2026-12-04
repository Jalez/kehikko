import { scrub, secretsLeft, type ScrubContext } from '../../src/shared/feedbackScrub.ts'
import { oneLine } from '../../src/shared/logLine.ts'

/**
 * Diagnostics a person may add to feedback on a module: off unless they tick it, shown to them
 * line by line before anything is sent, and any line removable. What `GET /host/feedback/diagnostics`
 * answers and what a POST to `/host/feedback` may carry back.
 *
 * ## What is in it
 *
 * The app's and the module's versions and protocols, the computer's macOS version, the module's
 * state here (its condition, how often it ended and was started again lately, the last failure the
 * host said about it), the last lines of the host's log that name the module, and the page's
 * warnings and errors about its frame. Never a conversation, never a file's contents: only log
 * lines, which are ids, origins and sentences the host wrote, scrubbed again here.
 *
 * ## Scrubbed, then checked again
 *
 * Every line goes through `scrub` (`src/shared/feedbackScrub.ts`) as it is read. What comes back
 * in a POST is the person's choice of those lines — and whatever a page sent — so it is checked
 * again (`checkDiagnostics`) before the issue is filed: a line scrubbing would still change is
 * refused, with what it holds, and nothing is sent.
 */

/** At most this many lines are added to an issue, each at most `LINE_MAX` characters. */
export const LINES_MAX = 80
export const LINE_MAX = 500
/** How many lines of the host's log, and of the page's, are offered. */
export const HOST_LINES = 20
export const FRAME_LINES = 10

export interface DiagnosticFacts {
  app: string | null
  host: string
  hostProtocol: string
  module: { id: string; version: string | null; protocol: string | null }
  os: string | null
  /** How the host sees the module now: its condition's sentence. */
  state: string | null
  /** How often its process ended and was started again on its own, lately. */
  restarts: number | null
  /** The last failure the host said about it, when there is one. */
  lastError: string | null
  /** The host's log, the lines naming this module. */
  hostLog: readonly string[]
  /** The page's log: warnings and errors about this module's frame. */
  frameLog: readonly string[]
}

/** The lines offered, scrubbed: headings, then facts, then log lines. */
export function diagnosticLines(facts: DiagnosticFacts, context: ScrubContext): string[] {
  const lines: string[] = [
    `Kehikot app: ${facts.app ?? 'not the desktop app'} · host ${facts.host} · protocol ${facts.hostProtocol}`,
    `Module: ${facts.module.id} ${facts.module.version ?? 'version unknown'} · protocol ${facts.module.protocol ?? 'unknown'}`,
    `System: ${facts.os ?? 'unknown'}`,
    `State: ${facts.state ?? 'unknown'}${facts.restarts ? ` · started again ${facts.restarts} time${facts.restarts === 1 ? '' : 's'} lately` : ''}`,
  ]
  if (facts.lastError) lines.push(`Last error: ${facts.lastError}`)
  if (facts.hostLog.length) lines.push('Host log:', ...facts.hostLog.slice(-HOST_LINES))
  if (facts.frameLog.length) lines.push('Frame errors:', ...facts.frameLog.slice(-FRAME_LINES))
  return lines.slice(0, LINES_MAX).map((line) => scrub(oneLine(line, LINE_MAX), context))
}

export type Checked = { ok: true; lines: string[] } | { ok: false; why: string }

/** What a POST carried as diagnostics: absent, or lines that may be sent. Refused when a line still holds a secret. */
export function checkDiagnostics(raw: unknown, context: ScrubContext): Checked {
  if (raw === undefined || raw === null) return { ok: true, lines: [] }
  if (!Array.isArray(raw) || raw.length > LINES_MAX || !raw.every((line) => typeof line === 'string' && line.length <= LINE_MAX)) {
    return { ok: false, why: `Diagnostics are at most ${LINES_MAX} lines of at most ${LINE_MAX} characters.` }
  }
  const lines = (raw as string[]).map((line) => oneLine(line, LINE_MAX)).filter((line) => line.trim())
  for (const [at, line] of lines.entries()) {
    const left = secretsLeft(line, context)
    if (left.length) {
      return {
        ok: false,
        why: `Line ${at + 1} of the diagnostics still holds ${left.join(' and ')}, so nothing was sent. Remove that line and send again.`,
      }
    }
  }
  return { ok: true, lines }
}

/** The issue's body with the diagnostics under it, folded, in a fence nothing in them can close. */
export function withDiagnostics(body: string, lines: readonly string[]): string {
  if (!lines.length) return body
  const longest = Math.max(2, ...lines.map((line) => Math.max(0, ...[...line.matchAll(/`+/g)].map((run) => run[0].length))))
  const fence = '`'.repeat(longest + 1)
  return [body, '', '<details><summary>Diagnostics</summary>', '', fence, ...lines, fence, '', '</details>'].join('\n')
}
