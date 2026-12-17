import { ASSUMED_LIMIT, cap, clock, decide, floorOf, LIMIT_SAID, NEAR, number, shareOf, type GitHubAccount } from './githubAccount.ts'
import { allowedBy, freeAgainAt } from './githubPace.ts'

export type Room = { ok: true } | { ok: false; until: number | null; why: string }

/**
 * Whether a tracker read may start (`server/trackers/readGate.ts`): `background` keeps to what the share allows by now
 * (`githubPace.ts`) and stops while the account is near its floor; `looking`, the item somebody has open, only stops
 * where every call would.
 */
export const roomOf = (account: Pick<GitHubAccount, 'graphql'>) => (read: 'background' | 'looking'): Room => {
  const { signedIn, limit, spend, backoff, share: part, now } = account.graphql()
  if (signedIn === false) return { ok: true }
  const said = decide({ resource: 'graphql', urgency: 'background', now, limit, spend, backoff, share: part })
  if (!said.go) return { ok: false, until: said.until, why: said.why }
  if (read === 'looking') return { ok: true }
  if (limit && limit.remaining < NEAR * floorOf(limit.limit)) {
    return { ok: false, until: limit.reset, why: `${cap(LIMIT_SAID.graphql)} is down to ${number(limit.remaining)} of ${number(limit.limit)}; Kehikot reads only what you open` }
  }
  const share = shareOf(limit?.limit ?? ASSUMED_LIMIT, part)
  if (spend.used < allowedBy(share, spend, now)) return { ok: true }
  const until = freeAgainAt(spend.used, share, spend)
  return { ok: false, until, why: `Kehikot spreads its share of ${LIMIT_SAID.graphql} over the hour; the next read is after ${clock(until)}` }
}
