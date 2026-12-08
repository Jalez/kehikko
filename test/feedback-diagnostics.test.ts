import { describe, expect, test } from 'bun:test'

import { feedbackDesk, type Ran, type Runner } from '../server/git/feedback.ts'
import { checkDiagnostics, diagnosticLines, LINES_MAX, withDiagnostics, type DiagnosticFacts } from '../server/git/feedbackDiagnostics.ts'
import type { ScrubContext } from '../src/shared/feedbackScrub.ts'

/*
 * Diagnostics on feedback: what is offered (scrubbed as it is read), what a POST may carry back
 * (checked again, and refused while a line still holds a secret), and how they sit in the issue.
 */

const context: ScrubContext = { home: '/Users/alice', projects: [{ name: 'secret-launch', path: '/Users/alice/Work/secret-launch' }] }

const facts: DiagnosticFacts = {
  app: '0.40.1',
  host: '0.40.1',
  hostProtocol: '2.120.0',
  module: { id: 'kehikot.journeys', version: '1.4.0', protocol: '>=2.100 <3' },
  os: 'macOS 26.1 (arm64)',
  state: 'Journeys is not answering at http://127.0.0.1:21154.',
  restarts: 2,
  lastError: 'Journeys stopped (exit 1): see /Users/alice/Library/Logs/Kehikot/kehikot.journeys.log',
  hostLog: [
    '2026-12-04T09:00:00.000Z INFO  [modules] kehikot.journeys started from /Users/alice/Library/Application Support/Kehikot/installed/kehikot.journeys',
    '2026-12-04T09:00:01.000Z WARN  [modules] kehikot.journeys token=abcd1234efgh5678 refused for project secret-launch',
  ],
  frameLog: ['2026-12-04T09:00:02.000Z ERROR [frames] kehikot.journeys frame said Authorization: Bearer abcdef0123456789abcdef'],
}

describe('diagnosticLines', () => {
  test('says versions, system, state, restarts, last error and the log lines, all scrubbed', () => {
    const lines = diagnosticLines(facts, context)
    expect(lines.slice(0, 5)).toEqual([
      'Kehikot app: 0.40.1 · host 0.40.1 · protocol 2.120.0',
      'Module: kehikot.journeys 1.4.0 · protocol >=2.100 <3',
      'System: macOS 26.1 (arm64)',
      'State: Journeys is not answering at http://127.0.0.1:21154. · started again 2 times lately',
      'Last error: Journeys stopped (exit 1): see ~/Library/Logs/Kehikot/kehikot.journeys.log',
    ])
    expect(lines).toContain('Host log:')
    expect(lines).toContain('Frame errors:')
    const all = lines.join('\n')
    for (const leaked of ['alice', 'abcd1234efgh5678', 'secret-launch', 'abcdef0123456789abcdef']) expect(all).not.toContain(leaked)
    expect(all).toContain('~/Library/Application Support/Kehikot/installed/kehikot.journeys')
  })

  test('a module that is not the desktop app, has no failure and no logs says only what is known', () => {
    const lines = diagnosticLines({ ...facts, app: null, restarts: 0, lastError: null, hostLog: [], frameLog: [] }, context)
    expect(lines).toEqual([
      'Kehikot app: not the desktop app · host 0.40.1 · protocol 2.120.0',
      'Module: kehikot.journeys 1.4.0 · protocol >=2.100 <3',
      'System: macOS 26.1 (arm64)',
      'State: Journeys is not answering at http://127.0.0.1:21154.',
    ])
  })
})

describe('checkDiagnostics', () => {
  test('absent is none; clean lines pass, blank ones go', () => {
    expect(checkDiagnostics(undefined, context)).toEqual({ ok: true, lines: [] })
    expect(checkDiagnostics(['State: fine', '  '], context)).toEqual({ ok: true, lines: ['State: fine'] })
  })

  test.each([
    ['a token typed back in', 'Host log: ghp_abcdefghijklmnopqrstuvwxyz0123456789'],
    ['a place token', 'Kehikot key for this conversation: Zq3Kd9fLmP0aB7xY2wE5rT8uV1'],
    ['a home path', 'at /Users/alice/.ssh/config'],
    ['a project', 'in /Users/alice/Work/secret-launch'],
    ['a password', 'password=hunter2hunter2'],
  ])('refuses %s, naming the line, and sends nothing', (_what, line) => {
    const checked = checkDiagnostics(['State: fine', line], context)
    expect(checked.ok).toBe(false)
    if (!checked.ok) expect(checked.why).toStartWith('Line 2 of the diagnostics still holds ')
  })

  test('refuses what is not a short list of short lines', () => {
    expect(checkDiagnostics('one line', context).ok).toBe(false)
    expect(checkDiagnostics(Array.from({ length: LINES_MAX + 1 }, () => 'x'), context).ok).toBe(false)
    expect(checkDiagnostics(['x'.repeat(501)], context).ok).toBe(false)
    expect(checkDiagnostics([3], context).ok).toBe(false)
  })
})

test('withDiagnostics folds them under the text, in a fence nothing in them closes', () => {
  expect(withDiagnostics('hello', [])).toBe('hello')
  const body = withDiagnostics('hello', ['a', 'has ```` four'])
  expect(body).toBe(['hello', '', '<details><summary>Diagnostics</summary>', '', '`````', 'a', 'has ```` four', '`````', '', '</details>'].join('\n'))
})

describe('the desk', () => {
  const ok = (out: string): Ran => ({ code: 0, out, err: '' })
  function world() {
    const calls: { argv: string[]; stdin?: string }[] = []
    const run: Runner = async (argv, options) => {
      calls.push({ argv, stdin: options?.stdin })
      if (argv[0] === 'git') return { code: 128, out: '', err: 'not a git repository' }
      if (argv[2] === 'create') return ok('https://github.com/Jalez/kehikko-journeys/issues/4')
      return ok('[]')
    }
    const desk = feedbackDesk({
      run,
      registration: (id) => (id === 'kehikot.journeys' ? { id, dir: '/i/kehikot.journeys' } : null),
      version: async () => '1.4.0',
      listed: (id) => (id === 'kehikot.journeys' ? { repo: 'Jalez/kehikko-journeys' } : null),
      installed: () => true,
      diagnose: async (id) => (id === 'kehikot.journeys' ? facts : null),
      scrubbing: () => context,
      fromPage: (request) => request.headers.get('origin') === 'http://127.0.0.1:4181',
    })
    return { desk, calls }
  }
  const sent = (diagnostics: unknown) => ({ module: 'kehikot.journeys', title: 't', body: 'It broke.', kehikko: null, space: null, diagnostics })

  test('the kept lines go under the text, before the stamp', async () => {
    const { desk, calls } = world()
    expect(await desk.create(sent(['State: fine', 'Module: kehikot.journeys 1.4.0']))).toMatchObject({ ok: true })
    const stdin = calls.find((call) => call.argv[2] === 'create')!.stdin!
    expect(stdin).toStartWith('It broke.\n\n<details><summary>Diagnostics</summary>\n\n```\nState: fine\nModule: kehikot.journeys 1.4.0\n```\n\n</details>\n\n— Sent from Kehikot')
  })

  test('none ticked: the issue is as before', async () => {
    const { desk, calls } = world()
    await desk.create(sent(undefined))
    expect(calls.find((call) => call.argv[2] === 'create')!.stdin).not.toContain('Diagnostics')
  })

  test('a line that still holds a secret stops the send before anything is asked of gh or git', async () => {
    const { desk, calls } = world()
    const made = await desk.create(sent(['State: fine', 'token: ghp_abcdefghijklmnopqrstuvwxyz0123456789']))
    expect(made).toMatchObject({ ok: false, status: 422 })
    expect(calls).toEqual([])
  })

  test('GET answers this host’s own page only, scrubbed; an unknown module is a 404', async () => {
    const { desk } = world()
    const at = (path: string) => new URL(`http://127.0.0.1:4181${path}`)
    const ask = (path: string, origin?: string) => desk.route(new Request(at(path), { headers: origin ? { origin } : {} }), at(path))
    expect((await ask('/host/feedback/diagnostics?module=kehikot.journeys', 'http://127.0.0.1:20999'))!.status).toBe(403)
    const good = await ask('/host/feedback/diagnostics?module=kehikot.journeys', 'http://127.0.0.1:4181')
    expect(good!.status).toBe(200)
    const { lines } = (await good!.json()) as { lines: string[] }
    expect(lines.join('\n')).not.toContain('alice')
    expect((await ask('/host/feedback/diagnostics?module=roadmap.journeys', 'http://127.0.0.1:4181'))!.status).toBe(200)
    expect((await ask('/host/feedback/diagnostics?module=nobody', 'http://127.0.0.1:4181'))!.status).toBe(404)
  })

  test('a POST carries diagnostics through to the check', async () => {
    const { desk, calls } = world()
    const url = new URL('http://127.0.0.1:4181/host/feedback')
    const answer = await desk.route(
      new Request(url, { method: 'POST', body: JSON.stringify({ ...sent(['at /Users/alice/x']) }) }),
      url,
    )
    expect(answer!.status).toBe(422)
    expect(calls).toEqual([])
  })
})
