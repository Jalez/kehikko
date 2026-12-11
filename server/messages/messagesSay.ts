import { LIMITS } from 'kehikot-module-protocol'

import { OUTSIDE_TOGETHER } from '../../src/shared/outside.ts'

/** What a sender is told when the message store keeps nothing (`AgentMessages.send` and `tell`): its bounds, in words. */
export const MESSAGES_SAY = {
  rate: (per: 'minute' | 'hour') =>
    `Too many messages from this session in the last ${per}: at most ${per === 'minute' ? LIMITS.MESSAGES_PER_MINUTE : LIMITS.MESSAGES_PER_HOUR}. Nothing was sent; send fewer, longer ones.`,
  noticeRate: (per: 'minute' | 'hour') =>
    `Too many notices from this module to that session in the last ${per}: at most ${per === 'minute' ? LIMITS.NOTICES_PER_MINUTE : LIMITS.NOTICES_PER_HOUR}. Nothing was sent; send fewer.`,
  observedRate: () => `Too many notices from this module to that session in the last hour: at most ${LIMITS.OBSERVED_PER_HOUR} to a session that did not ask. Nothing was sent; send fewer.`,
  tellRate: () => `Too much news from this module in the last hour: at most ${LIMITS.MESSAGES_PER_HOUR}. Nothing was sent; merge it into fewer messages.`,
  outsideRate: (per: 'minute' | 'hour') =>
    `Too many messages from conversations outside Kehikot to this project in the last ${per}: at most ${OUTSIDE_TOGETHER * (per === 'minute' ? LIMITS.MESSAGES_PER_MINUTE : LIMITS.MESSAGES_PER_HOUR)} from all of them together. Nothing was sent; send fewer, longer ones, later.`,
  personRate: () => `Too many of your messages through this module in the last minute: at most ${LIMITS.PERSON_MESSAGES_PER_MINUTE}. Nothing was sent; wait a moment.`,
  empty: 'A message says something: the body was empty once its control characters were taken out. Nothing was sent.',
} as const
