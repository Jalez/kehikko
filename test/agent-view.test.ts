import { describe, expect, test } from 'bun:test'

import { SESSION_MOST, cannotShow, keepsContract, viewAddress } from '../src/host/agentView.ts'
import { agentViews } from '../server/agents/agentViews.ts'

/*
 * Framing an agent module's own view of one conversation (protocol 2.121.0; a draft's conversation): the view's
 * address with the session encoded and kept on the module's origin, and the fallback for a module older than the contract.
 */

describe('the view’s address', () => {
  const entryAt = 'http://agent.kehikot.localhost:4170/app?x=1'

  test('the session URL-encoded where {session} is, on the module’s origin', () => {
    expect(viewAddress(entryAt, '/app?session={session}', '0b6c5a1e-9a43')).toBe('http://agent.kehikot.localhost:4170/app?session=0b6c5a1e-9a43')
    expect(viewAddress(entryAt, '/app?view=1&session={session}', 'a b/ü')).toBe('http://agent.kehikot.localhost:4170/app?view=1&session=a%20b%2F%C3%BC')
  })

  test('hostile ids stay inside the query, or are not framed at all', () => {
    for (const hostile of ['../../etc/passwd', '//evil.example/x', 'a&session=b#frag', '%2e%2e%2f', 'javascript:alert(1)', '"><script>', '?x=1&y=2']) {
      const address = viewAddress(entryAt, '/app?session={session}', hostile)!
      const at = new URL(address)
      expect([hostile, at.origin, at.pathname, at.searchParams.get('session'), at.hash]).toEqual([hostile, 'http://agent.kehikot.localhost:4170', '/app', hostile, ''])
    }
    expect(viewAddress(entryAt, '/app?session={session}', '')).toBeNull()
    expect(viewAddress(entryAt, '/app?session={session}', 'a\nb')).toBeNull()
    expect(viewAddress(entryAt, '/app?session={session}', 'a\u0000')).toBeNull()
    expect(viewAddress(entryAt, '/app?session={session}', 'x'.repeat(SESSION_MOST + 1))).toBeNull()
    expect(viewAddress(entryAt, '/app', 's1')).toBeNull()
    expect(viewAddress('not an address', '/app?session={session}', 's1')).toBeNull()
  })
})

describe('a module older than the contract', () => {
  test('framed only from 2.121.0; unknown is older; it says so in one line', () => {
    expect([keepsContract('2.121.0'), keepsContract('2.122.3'), keepsContract('3.0.0')]).toEqual([true, true, true])
    expect([keepsContract('2.120.9'), keepsContract('2.115.1'), keepsContract(null), keepsContract(undefined), keepsContract('x')]).toEqual([false, false, false, false, false])
    expect(cannotShow('Codex')).toBe("Codex can't show this conversation here yet.")
  })

  test('the host lists each agent module’s view and whether its build keeps the contract, naming none of them', () => {
    const tasks = { name: 'T', program: 'p', start: '/api/start', view: '/app?session={session}' }
    expect(
      agentViews([
        { id: 'kehikot.new', name: 'New', services: { 'agent.tasks': tasks }, build: { protocol: '2.121.0' } },
        { id: 'kehikot.old', name: 'Old', services: { 'agent.tasks': tasks }, build: { protocol: '2.115.1' } },
        { id: 'kehikot.none', name: 'None', services: { 'agent.tasks': tasks }, build: null },
        { id: 'kehikot.broken', name: 'Broken', services: { 'agent.tasks': { ...tasks, view: '/app' } }, build: { protocol: '2.121.0' } },
        { id: 'kehikot.notes', name: 'Notes', build: { protocol: '2.121.0' } },
      ]),
    ).toEqual([
      { module: 'kehikot.new', name: 'New', view: '/app?session={session}', current: true },
      { module: 'kehikot.none', name: 'None', view: '/app?session={session}', current: false },
      { module: 'kehikot.old', name: 'Old', view: '/app?session={session}', current: false },
    ])
  })
})

