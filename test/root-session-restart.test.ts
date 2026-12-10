import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { PARENT_SAYS } from '../server/agents/orchestrator/parentSays.ts'
import { HOST_ID } from '../server/projects/kehikot.ts'
import { Host } from '../behaviour/harness/host.ts'
import { Agent } from '../behaviour/harness/screens.ts'

/*
 * #691: after Kehikot restarted, a conversation its agent module had started at Root was no longer known as a session:
 * send_message refused it, and the parent tools refused it as a place it had named itself.
 *
 * The conversation's identity is its place token, on the door URL its module hands it. A restarted host keeps the token
 * and what the module last said of it (`door_tokens`, frame.sqlite), so a call that CARRIES the token is answered as
 * before (`place-restart.test.ts`). What broke was the handing: an agent module that starts or resumes a conversation
 * asks `POST /host/place` for its doors, and gives up after 1.5 s (the agent kit's `hostPlace`). The host answered that
 * only after a whole sweep of every registered module — on a restarted host the first one, with every module starting
 * at once and each manifest given 2.5 s. So the module gave up, the conversation was resumed with no Kehikot doors of
 * its own, and the agent fell back to the person's saved entries, which carry no token.
 *
 * Here, on a real host with a module that does not answer its manifest (as one still starting does): the module's
 * `POST /host/place` is answered at once, before and after a restart on another port, with the host's door carrying the
 * same token; and the conversation, on its new connection, sends as a session and keeps its parent role.
 */

const MODULE = 'kehikot.alpha'
const TOKEN = `alpha-root-${'r'.repeat(24)}`
/** How long an agent module waits for `POST /host/place` (the agent kit's `hostPlace`, 1500 ms), less a margin. */
const MODULE_WAITS_MS = 1000

let host: Host
/** A registered module whose server holds every request and never answers: a module still starting. */
let hung: ReturnType<typeof Bun.serve>

/** What the agent module asks when it starts or resumes the conversation, and how long the host took. */
async function askDoors(): Promise<{ ms: number; said: { ok?: boolean; token?: string; doors?: { module: string; url: string }[] } }> {
  const began = performance.now()
  const response = await host.fetch('/host/place', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ module: MODULE, token: TOKEN, project: host.project, kehikko: null, messages: true }),
  })
  const said = (await response.json()) as { ok?: boolean; token?: string; doors?: { module: string; url: string }[] }
  return { ms: performance.now() - began, said }
}

beforeAll(async () => {
  host = new Host('root-session-restart')
  hung = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Promise<Response>(() => {}) })
  writeFileSync(join(host.root, 'modules', 'kehikot.starting.json'), JSON.stringify({ url: `http://127.0.0.1:${hung.port}`, keep: true }))
  await host.start()
  await host.addModule(MODULE, 'Alpha')
}, 60_000)

afterAll(async () => {
  await host.stop()
  hung.stop(true)
})

describe('a Root conversation its module started is still a session after a host restart (#691)', () => {
  test('its module is handed the doors at once, and the conversation sends and stays the parent, before and after a restart on another port', async () => {
    /* The module files the conversation at Root and issues its token (its record says Root). */
    await host.placeConversation(MODULE, TOKEN, 'alpha-root', [])
    const first = await askDoors()
    expect(first.said.ok).toBe(true)
    expect(first.ms).toBeLessThan(MODULE_WAITS_MS)
    const door = first.said.doors?.find((one) => one.module === HOST_ID)
    expect(door?.url).toBe(`${host.api}/mcp?kehikot-place=${TOKEN}`)

    const before = new Agent(host, TOKEN)
    await before.must('edit_space', { project: host.project, create: { parent: [], name: 'Auth', id: 'auth', summary: 'Signing in to the app.' } })
    expect(await before.must('send_message', { body: 'Root here.', to: { project: true } })).toContain('Sent (message #')
    expect(await before.must('read_orchestration')).toContain('parent')

    /* Kehikot restarts, and the desktop shell seats it on another port. */
    const was = host.port
    host.port = 0
    await host.restart()
    expect(host.port).not.toBe(was)

    /* The module resumes the conversation: it asks for its doors again with the same token, at the new address. */
    const again = await askDoors()
    expect(again.said.ok).toBe(true)
    expect(again.ms).toBeLessThan(MODULE_WAITS_MS)
    expect(again.said.doors?.find((one) => one.module === HOST_ID)?.url).toBe(`${host.api}/mcp?kehikot-place=${TOKEN}`)

    /* A new connection on the new port, as the agent's client opens one: the same conversation, with its key and its parent role. */
    const after = new Agent(host, TOKEN)
    const sent = await after.must('send_message', { body: 'Still Root.', to: { project: true } })
    expect(sent).toContain('Sent (message #')
    expect(sent).not.toContain('outside Kehikot')
    expect(await after.must('read_orchestration')).toContain('parent')
    const start = await after.call('start_in_space', { space: ['auth'], title: 'Build it', brief: 'Build the sub-space.' })
    expect(start.text).not.toBe(PARENT_SAYS.named('start_in_space'))
    expect(start.text).not.toContain('isn’t known to Kehikot as a session')

    expect(host.problems()).toEqual([])
  }, 90_000)

  test('the door asks no client for credentials: no OAuth metadata, no 401', async () => {
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server']) {
      const response = await host.fetch(path)
      expect(response.status).toBe(404)
    }
    const listed = await host.fetch(`/mcp?kehikot-place=${TOKEN}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    })
    expect(listed.status).toBe(200)
    expect(listed.headers.get('www-authenticate')).toBeNull()
  })
})
