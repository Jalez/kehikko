import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { messageReadResult } from 'kehikot-module-protocol'
import { knockNames, tokenName } from 'kehikot-module-protocol/serve'

import { ensureDoorPlaces } from '../server/messages/doorPlaces.ts'
import { byToken } from '../server/messages/knockNames.ts'
import type { MessageAsked } from '../server/messages/messageRoutes.ts'
import { peekAnswer } from '../server/messages/peekAnswer.ts'

/*
 * #548, the rest: a delivering module that listed its sessions asked `messages.read` once per session, and the host
 * checked its server pass behind each ask. `messages.peek` (protocol 2.163.0) reads them all in one question. And a
 * knock named a session by the host's id alone, which the module may key by another: it now names each token too.
 */

const token = (n: number) => String(n).padStart(2, '0').repeat(16)
const YOU = { module: 'stand.alpha', session: 'a-1', place: { epic: 'epic-e', parts: [], kehikko: 'writing' } }

describe('messages.peek', () => {
  test('nineteen tokens: one answer, each read as messages.read without unread', async () => {
    const reads: { token: string; limit: number }[] = []
    const read = async (one: string, limit: number): Promise<MessageAsked> => {
      reads.push({ token: one, limit })
      return { ok: true, data: messageReadResult.parse({ messages: [], unread: 0, you: YOU }) }
    }
    const tokens = Array.from({ length: 19 }, (_, n) => token(n))
    const said = await peekAnswer(read, { tokens, limit: 5 })
    expect(said.ok).toBe(true)
    expect(reads).toEqual(tokens.map((one) => ({ token: one, limit: 5 })))
    expect((said as { data: { reads: { token: string; ok: boolean }[] } }).data.reads.map((one) => [one.token, one.ok])).toEqual(tokens.map((one) => [one, true]))
  })

  test('a token this host does not hold says why in its own entry; the rest are answered', async () => {
    const read = async (one: string): Promise<MessageAsked> =>
      one === token(2) ? { ok: false, refused: 'project', error: 'no session behind it' } : { ok: true, data: messageReadResult.parse({ messages: [], unread: 0, you: YOU }) }
    const said = await peekAnswer(read, { tokens: [token(1), token(2)] })
    expect((said as { data: { reads: unknown[] } }).data.reads).toEqual([
      { token: token(1), ok: true, data: messageReadResult.parse({ messages: [], unread: 0, you: YOU }) },
      { token: token(2), ok: false, why: 'no session behind it' },
    ])
  })

  test('a malformed question is refused whole', async () => {
    const said = await peekAnswer(async () => ({ ok: true, data: null }), { tokens: [] })
    expect(said.ok).toBe(false)
  })
})

describe('a knock names a session by its tokens too', () => {
  function db() {
    const one = new Database(':memory:')
    ensureDoorPlaces(one)
    const put = one.query('insert into door_tokens (token, module, project_uid, made, used, session) values (?, ?, ?, 0, 0, ?)')
    put.run(token(1), 'stand.alpha', 'p', 'conv-1')
    put.run(token(2), 'stand.alpha', 'p', 'conv-1')
    put.run(token(3), 'stand.beta', 'p', 'conv-1')
    return one
  }

  test('a session the module keys by another id is still named by a name it matches', () => {
    const named = byToken(db(), [{ module: 'stand.alpha', session: 'conv-1' }])
    expect(named).toEqual([
      { module: 'stand.alpha', session: 'conv-1' },
      { module: 'stand.alpha', session: tokenName(token(1)) },
      { module: 'stand.alpha', session: tokenName(token(2)) },
    ])
    /* The module keyed it by its settled id, not `conv-1`: its names still meet the knock's. */
    const names = knockNames({ key: 'settled-id', token: token(2) })
    expect(names.some((one) => named!.some((that) => that.session === one))).toBe(true)
  })

  test('a knock for a whole module, a place or nobody is passed as it was', () => {
    const one = db()
    expect(byToken(one, undefined)).toBeUndefined()
    expect(byToken(one, [])).toEqual([])
    expect(byToken(one, [{ module: 'stand.alpha' }])).toEqual([{ module: 'stand.alpha' }])
  })
})
