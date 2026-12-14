import { ORCHESTRATION_EVENTS, type DigestFact, type OrchestrationEventKind } from 'kehikot-module-protocol'

/**
 * No news, no wake (#697, a live case: "⟦Sub-spaces · wake #2⟧ 0 things in your sub-spaces. At work 3 of 3; 5 of 8
 * starts left this hour; 4 queued."). A wake starts a whole agent turn; one whose digest has no line — a heartbeat while
 * runs work and starts wait in the queue, or only echoes — told it nothing. The budget and the queue are said in every
 * wake's head, never news on their own: read_orchestration says them whenever asked.
 *
 * A fact is news when the digest says a line of it (`parentDigest`): a kind the protocol knows, not an echo.
 */
export const isNews = (fact: DigestFact): boolean => {
  const kind = ORCHESTRATION_EVENTS[fact.kind as OrchestrationEventKind] as { class: string } | undefined
  return kind !== undefined && kind.class !== 'echo'
}
