export const QUESTION_WAKE_MS = 60_000

type Session = { module: string; session: string }
type Pending = { project: number; id: number; at: number }

export interface WakeLedger {
  pending(project?: number): Pending[]
  recover(project: number, id: number): Session | undefined
}

/** One deadline per question, including across repeated Inbox changes. Only the
 * ledger can authorize a wake. It checks the current receipt and recipient and
 * reserves the attempt before any provider I/O. */
export function questionWake(
  ledger: WakeLedger,
  wake: (project: number, to: Session) => void,
  now: () => number,
  setTimer: (run: () => void, ms: number) => unknown,
) {
  const scheduled = new Set<string>()
  return (project?: number) => {
    for (const row of ledger.pending(project)) {
      const key = row.project + '/' + row.id
      if (scheduled.has(key)) continue
      scheduled.add(key)
      setTimer(() => {
        scheduled.delete(key)
        const to = ledger.recover(row.project, row.id)
        if (to?.session) wake(row.project, to)
      }, Math.max(0, row.at + QUESTION_WAKE_MS - now()))
    }
  }
}

/** Never cross the threshold where knockBody would omit the session filter. */
export function wakeNames(to: Session, aliases: readonly { module: string; session?: string }[], limit: number) {
  const names = new Set([to.session])
  for (const alias of aliases) {
    if (names.size >= limit) break
    // byToken supplies the original name and protocol tokenName digests only.
    if (alias.module === to.module && alias.session && /^t-[\w-]{16}$/.test(alias.session)) names.add(alias.session)
  }
  return new Map([[to.module, names]])
}
