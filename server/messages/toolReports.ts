import type { Database } from 'bun:sqlite'
import { laterToolReport, sessionsToolsParams, sessionsToolsResult, type SessionsToolsResult, type ToolReport } from 'kehikot-module-protocol'

import { issuerOf } from './doorPlaces.ts'

/**
 * When each conversation last made a tool call, as its module says it (`sessions.tools`, protocol 2.192.0): exact, where
 * a token's last use is also a module reading messages for an idle conversation, and a long call looks like silence.
 * Read by the stalled rule (`quietRuns.ts`) and by the words for a message not shown yet (`decisionAnswers.ts`).
 *
 * In memory only: a restarted host has none until a module's next report, and then goes by what it went by before. Never
 * which tool; the protocol carries no such thing.
 */
export type ToolSeen = Pick<ToolReport, 'at' | 'phase'>

/** More conversations than run at once; the ones reported longest ago go first. */
const SEEN_MAX = 2000
const kept = new WeakMap<Database, Map<string, ToolSeen>>()

/** What its module last said of the conversation behind a token; null when it never did, which says nothing of its tool calls. */
export const toolSeen = (db: Database, token: string): ToolSeen | null => kept.get(db)?.get(token) ?? null

/** `sessions.tools`, from a module whose pass and grant were held already: kept only for the tokens that module issued. */
export function toolsAnswer(db: Database, module: string, params: unknown, now = Date.now()): { ok: true; data: SessionsToolsResult } | { ok: false; reason: 'failed'; error: string } {
  const asked = sessionsToolsParams.safeParse(params)
  if (!asked.success) return { ok: false, reason: 'failed', error: 'sessions.tools takes { reports: [{ token, at, phase: pre | post }] }, each session once.' }
  const seen = kept.get(db) ?? new Map<string, ToolSeen>()
  kept.set(db, seen)
  const unknown: string[] = []
  for (const { token, at, phase } of asked.data.reports) {
    if (issuerOf(db, token)?.module !== module) {
      unknown.push(token)
      continue
    }
    const later = laterToolReport(seen.get(token) ?? null, { at, phase }, now)
    seen.delete(token)
    seen.set(token, later)
  }
  for (const token of seen.keys()) {
    if (seen.size <= SEEN_MAX) break
    seen.delete(token)
  }
  return { ok: true, data: sessionsToolsResult.parse({ unknown }) }
}
