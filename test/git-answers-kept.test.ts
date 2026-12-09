import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { askGit, forgetGitAnswers, kehikotInGit, projectFileInGit } from '../server/base/projectIdentity.ts'

/*
 * What git tracks in a project is asked once while its index is unchanged (`projectIdentity.ts`): all
 * projects at once, without holding the loop, before the start's migrations — and the synchronous
 * questions after that spawn nothing. The start used to ask two `spawnSync`s per project, twice over.
 */

const made: string[] = []
afterEach(() => {
  forgetGitAnswers()
  for (const one of made.splice(0)) rmSync(one, { recursive: true, force: true })
})

function git(cwd: string, ...args: string[]): void {
  Bun.spawnSync(['git', '-C', cwd, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { stdout: 'ignore', stderr: 'ignore' })
}

function project(committed: 'nothing' | 'kehikot' | 'id'): string {
  const dir = mkdtempSync(join(tmpdir(), 'git-answers-'))
  made.push(dir)
  mkdirSync(join(dir, '.kehikot'))
  writeFileSync(join(dir, '.kehikot', 'project.json'), '{}')
  writeFileSync(join(dir, '.kehikot', 'other.json'), '{}')
  git(dir, 'init', '-q')
  writeFileSync(join(dir, 'README.md'), 'x')
  if (committed === 'kehikot') git(dir, 'add', '-f', 'README.md', '.kehikot/other.json')
  else if (committed === 'id') git(dir, 'add', '-f', 'README.md', '.kehikot/project.json')
  else git(dir, 'add', 'README.md')
  git(dir, 'commit', '-qm', 'first')
  return dir
}

test('asked once for every project at once, then answered without spawning anything', async () => {
  const plain = project('nothing')
  const kehikot = project('kehikot')
  const id = project('id')
  const none = mkdtempSync(join(tmpdir(), 'git-answers-none-'))
  made.push(none)
  await askGit([plain, kehikot, id, none])
  const spawnSync = Bun.spawnSync
  let spawned = 0
  ;(Bun as { spawnSync: unknown }).spawnSync = (...args: unknown[]) => {
    spawned++
    return (spawnSync as (...a: unknown[]) => unknown)(...args)
  }
  try {
    expect([plain, kehikot, id].map((one) => projectFileInGit(one))).toEqual(['untracked', 'untracked', 'tracked'])
    expect([plain, kehikot, id].map((one) => kehikotInGit(one))).toEqual([false, true, true])
    expect(projectFileInGit(none)).toBe('unknown')
    expect(kehikotInGit(none)).toBe(false)
    expect(spawned).toBe(0)
  } finally {
    ;(Bun as { spawnSync: unknown }).spawnSync = spawnSync
  }
})

test('a folder the start did not ask about is asked once, synchronously, with the same answers', () => {
  const id = project('id')
  expect(projectFileInGit(id)).toBe('tracked')
  expect(kehikotInGit(id)).toBe(true)
  const plain = project('nothing')
  expect(kehikotInGit(plain)).toBe(false)
  expect(projectFileInGit(plain)).toBe('untracked')
})

test('asked again once the index changed: a file untracked, or committed, after it was asked', async () => {
  const id = project('id')
  await askGit([id])
  expect(projectFileInGit(id)).toBe('tracked')
  git(id, 'rm', '-q', '--cached', '.kehikot/project.json')
  expect(projectFileInGit(id)).toBe('untracked')
  expect(kehikotInGit(id)).toBe(false)
  git(id, 'add', '-f', '.kehikot/other.json')
  expect(kehikotInGit(id)).toBe(true)
})

test('the start asks git before its migrations, and once', () => {
  const server = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
  const asked = server.indexOf('askGit(opening)')
  expect(asked).toBeGreaterThan(-1)
  expect(asked).toBeLessThan(server.indexOf('const settled = adopt(db)'))
  /* Not a second pass over every project to say what the first met (`hearTreeNotices`). */
  expect(server).not.toContain('migrateTree(')
})
