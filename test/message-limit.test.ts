import { describe, expect, test } from 'bun:test'
import { LIMITS } from 'kehikot-module-protocol'

import { doorMessageTools } from '../server/messages/doorMessages.ts'
import { MESSAGE_ROUTE_SAYS } from '../server/messages/messageRoutes.ts'
import { OUTSIDE_BODY, OUTSIDE_LIMIT_SAID } from '../src/shared/outside.ts'

/**
 * #706: send_message refused a message from a conversation outside Kehikot past `OUTSIDE_BODY` characters (about 1750:
 * Kehikot's head goes before it) while its description said only the protocol's 2000. The limit is said once
 * (`OUTSIDE_LIMIT_SAID`), and the description and the refusal both say that sentence. The refusal at the limit itself
 * is proven in `outside-messages.test.ts`.
 */
describe('send_message says the limit it enforces', () => {
  test('the sentence names the number the check uses', () => {
    expect(OUTSIDE_BODY).toBeLessThan(LIMITS.MESSAGE_BODY)
    expect(OUTSIDE_LIMIT_SAID).toContain(`at most ${OUTSIDE_BODY} characters`)
  })

  test('the description and the refusal say it', () => {
    const send = doorMessageTools().find((one) => one.name === 'send_message')!
    expect(send.description).toContain(OUTSIDE_LIMIT_SAID)
    expect(send.description).toContain(`${LIMITS.MESSAGE_BODY} characters`)
    expect(MESSAGE_ROUTE_SAYS.outsideLong).toBe(`${OUTSIDE_LIMIT_SAID} Nothing was sent.`)
    expect(doorMessageTools().find((one) => one.name === 'read_messages')!.description).not.toContain(OUTSIDE_LIMIT_SAID)
  })
})
