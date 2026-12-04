import { describe, expect, test } from 'bun:test'

import { PROJECT_MARK, scrub, secretsLeft, type ScrubContext } from '../src/shared/feedbackScrub.ts'

/*
 * What diagnostics added to feedback are scrubbed of before a person sees them, and checked for
 * again before an issue is filed. Each fixture is something that must never reach a public issue.
 */

const context: ScrubContext = {
  home: '/Users/alice',
  projects: [
    { name: 'secret-launch', path: '/Users/alice/Work/secret-launch' },
    { name: 'Acme Payroll', path: '/Volumes/data/acme-payroll' },
  ],
}

const SECRETS: [string, string][] = [
  ['a GitHub token', 'pushed with ghp_abcdefghijklmnopqrstuvwxyz0123456789'],
  ['a fine-grained GitHub token', 'GH: github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz'],
  ['a GitLab token', 'glpat-abcdefghij0123456789xyz'],
  ['an OpenAI-shaped key', 'key sk-proj-abcdefghijklmnop0123'],
  ['an AWS access key', 'AKIAIOSFODNN7EXAMPLE used'],
  ['a bearer header', 'Authorization: Bearer abcdef0123456789abcdef'],
  ['a JSON web token', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'],
  ['a password in a URL', 'fetching https://bob:hunter2@example.com/x'],
  ['a password field', '{"password": "correct horse battery"}'],
  ['an api_key query', 'GET /v1?api_key=abc123def456&x=1'],
  ['a place token by name', 'send_message placeToken=Zq3Kd9fLmP0aB7xY2wE5rT8uV1'],
  ['a place token in words', 'Kehikot key for this conversation: Zq3Kd9fLmP0aB7xY2wE5rT8uV1 — if the door says'],
  ['an unnamed random key', 'started with Zq3Kd9fLmP0aB7xY2wE5rT8uV1nH4 as its key'],
  ['a private key', '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----'],
  ['a home path', 'read /Users/alice/.config/thing/settings.json'],
  ['somebody else’s home path', 'error in /Users/bob/notes.txt'],
  ['a project folder', 'opened /Volumes/data/acme-payroll/README.md'],
  ['a project name', 'switched to Acme Payroll'],
]

describe('scrub', () => {
  test.each(SECRETS)('removes %s', (_what, line) => {
    const out = scrub(line, context)
    expect(out).not.toBe(line)
    expect(secretsLeft(out, context)).toEqual([])
    for (const leaked of ['ghp_', 'github_pat_', 'glpat-', 'sk-proj', 'AKIA', 'eyJhbGci', 'hunter2', 'correct horse', 'abc123def456', 'Zq3Kd9fLmP0aB7xY2wE5rT8uV1', 'b3BlbnNzaC1r', 'alice', 'bob/', 'acme-payroll', 'Acme Payroll']) {
      expect(out).not.toContain(leaked)
    }
  })

  test('writes the home folder as ~ and a project as <project>', () => {
    expect(scrub('log at /Users/alice/Library/Logs/x.log', context)).toBe('log at ~/Library/Logs/x.log')
    expect(scrub('in /Users/alice/Work/secret-launch/src/a.ts', context)).toBe(`in ${PROJECT_MARK}/src/a.ts`)
    expect(scrub('project secret-launch opened', context)).toBe(`project ${PROJECT_MARK} opened`)
  })

  test('keeps what a reader needs: ids, versions, commits, uuids, ports', () => {
    const line = 'kehikot.journeys 1.4.0 (f00dfac) commit f00dfacecafe0123456789abcdef0123456789ab run 3f2b1c9e-8d7a-4e6f-9b0c-1a2b3c4d5e6f on http://127.0.0.1:21154'
    expect(scrub(line, context)).toBe(line)
    expect(secretsLeft(line, context)).toEqual([])
  })

  test('scrubbing twice is scrubbing once', () => {
    for (const [, line] of SECRETS) {
      const once = scrub(line, context)
      expect(scrub(once, context)).toBe(once)
    }
  })
})

describe('secretsLeft', () => {
  test('says what is still there, each kind once', () => {
    expect(secretsLeft('token=abcdefgh12345678 and /Users/alice/x', context)).toEqual(['a token, key or password', 'a home folder path'])
    expect(secretsLeft('Kehikot key for this conversation: Zq3Kd9fLmP0aB7xY2wE5rT8uV1', context)).toContain('a conversation’s Kehikot key')
    expect(secretsLeft('nothing here', context)).toEqual([])
  })

  test('without the home folder or the projects (the page) it still finds every token and any /Users path', () => {
    const page: ScrubContext = { home: null, projects: [] }
    for (const [what, line] of SECRETS.filter(([what]) => !what.startsWith('a project'))) {
      expect({ what, left: secretsLeft(line, page).length > 0 }).toEqual({ what, left: true })
    }
  })
})
