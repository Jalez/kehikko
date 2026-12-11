import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { holdsStaleList, mcp, type Door } from '../server/mcp/mcp.ts'
import { mcpDesk } from '../server/mcp/mcpRoutes.ts'
import { answerDoorMessage, doorMessageTools, type DoorMessageDeps } from '../server/messages/doorMessages.ts'
import { MESSAGE_KEY_KEEP_MS, MessageKeys, sendKeyed } from '../server/messages/messageKeys.ts'
import type { Here } from '../server/messages/doorPlaces.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject, type Project } from '../server/projects/projects.ts'

/*
 * #795: the kehikko door's calls failed with ECONNRESET under load while the host was up. A tool call slower than the
 * listener's idle timeout had its socket closed under it; and send_message, failed so on its way back, could not be sent
 * again without sending it twice. A call is now the caller's to end, and a message has a key of its own.
 */

let db: Database
let folder: string
let project: Project
let now: number

beforeEach(() => {
  db = open(':memory:')
  folder = mkdtempSync(join(tmpdir(), 'door-resets-'))
  const added = addProject(db, folder, 'thesis')
  if (!added.ok) throw new Error(added.why)
  project = added.project
  now = 1_800_000_000_000
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

const here = (): Here => ({ token: 'tok-aaaaaaaaaaaaaaaaaaaaaa', via: 'token', module: 'kehikot.claude', conversation: 'c-root', project, epic: null, parts: [], key: null, canvas: null }) as Here

function deps(keys: MessageKeys): DoorMessageDeps & { sends: number } {
  const out = {
    sends: 0,
    keys,
    serverAnswer: async () => {
      out.sends += 1
      return { ok: true as const, data: { outcome: 'sent', id: 40 + out.sends, why: '' } }
    },
    deliverers: () => [],
    outside: undefined,
    reach: () => null,
  }
  return out as unknown as DoorMessageDeps & { sends: number }
}

describe('a message with a key of its own', () => {
  test('sent once: the same key again says it was sent, as which message, and sends nothing', async () => {
    const d = deps(new MessageKeys(db, () => now))
    const first = await answerDoorMessage('send_message', { body: 'stand down', to: { space: ['support'] }, key: 'stand-down-1' }, here(), d)
    expect(first.failed).toBe(false)
    const again = await answerDoorMessage('send_message', { body: 'stand down', to: { space: ['support'] }, key: 'stand-down-1' }, here(), d)
    expect(again).toEqual({ text: `Already sent as message #41, with this key; not sent again. In ${project.name}.`, failed: false })
    expect(d.sends).toBe(1)
  })

  test('another key, no key, or a key that is not one: sent each time', async () => {
    const d = deps(new MessageKeys(db, () => now))
    for (const key of ['stand-down-2', undefined, 'short', 'has space in it']) await answerDoorMessage('send_message', { body: 'x', to: { space: ['support'] }, ...(key ? { key } : {}) }, here(), d)
    expect(d.sends).toBe(4)
  })

  test('a key is another sender’s to use too, and is forgotten after a day', async () => {
    const keys = new MessageKeys(db, () => now)
    keys.keep(project.id, 'kehikot.claude\nc-root', 'stand-down-1', 41)
    expect(keys.sent(project.id, 'kehikot.claude\nc-root', 'stand-down-1')).toBe(41)
    expect(keys.sent(project.id, 'kehikot.claude\nc-other', 'stand-down-1')).toBeNull()
    now += MESSAGE_KEY_KEEP_MS + 1
    expect(keys.sent(project.id, 'kehikot.claude\nc-root', 'stand-down-1')).toBeNull()
  })

  /* Protocol 2.174.0: a module's forwarder sends its key on `messages.send`; the host keeps it there too. */
  test('messages.send with a key: once, then repeated with the message it became', () => {
    const keys = new MessageKeys(db, () => now)
    let sends = 0
    const send = () => ({ ok: true as const, id: 70 + ++sends })
    expect(sendKeyed(keys, project.id, 'kehikot.codex\ns1', 'k-forwarded-1', send)).toEqual({ ok: true, id: 71 })
    expect(sendKeyed(keys, project.id, 'kehikot.codex\ns1', 'k-forwarded-1', send)).toEqual({ ok: true, id: 71, repeated: true })
    expect(sendKeyed(keys, project.id, 'kehikot.codex\ns1', undefined, send)).toEqual({ ok: true, id: 72 })
    expect(sendKeyed(undefined, project.id, 'kehikot.codex\ns1', 'k-forwarded-1', send)).toEqual({ ok: true, id: 73 })
    expect(sends).toBe(3)
  })

  test('send_message lists the key', () => {
    const send = doorMessageTools().find((one) => one.name === 'send_message')!
    expect((send.inputSchema as { properties: Record<string, unknown> }).properties.key).toBeDefined()
  })
})

describe('a call at the door is the caller’s to end', () => {
  test('a POST to /mcp lifts the listener’s idle timeout before anything else', async () => {
    const patient: Request[] = []
    const routes = mcpDesk({
      mcp,
      stale: holdsStaleList,
      patient: (request) => void patient.push(request),
      about: { name: 'kehikko', version: '0.0.0-test' },
      door: async () => ({ db, here: null, session: null, places: { open: () => null, bind: () => null } }) as unknown as Door,
    })
    const request = new Request('http://127.0.0.1:4170/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) })
    await routes.route(request, new URL(request.url))
    expect(patient).toEqual([request])
  })
})
