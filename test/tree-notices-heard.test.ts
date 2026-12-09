import { afterEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { hearTreeNotices, migrateTree, treeNotices } from '../server/projects/treeMigration.ts'

/*
 * The start moves every project before the Inbox exists. What those moves met — a committed `.kehikot`
 * to offer the move for — is said once the server listens (`hearTreeNotices`), instead of moving every
 * project a second time to say it.
 */

const made: string[] = []
afterEach(() => {
  delete treeNotices.tell
  delete treeNotices.waits
  for (const one of made.splice(0)) rmSync(one, { recursive: true, force: true })
})

test('a committed .kehikot met before anybody listened is offered once the server listens, and once', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'tree-heard-')))
  made.push(dir)
  mkdirSync(join(dir, '.kehikot', 'host'), { recursive: true })
  writeFileSync(join(dir, '.kehikot', 'host', 'trackers.json'), '{}')
  const git = (...args: string[]) => Bun.spawnSync(['git', '-C', dir, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...args], { stdout: 'ignore', stderr: 'ignore' })
  git('init', '-q')
  git('add', '-A', '-f')
  git('commit', '-qm', 'first')

  expect(migrateTree(dir, () => {})).toMatchObject({ outcome: 'skipped', tracked: true })
  expect(migrateTree(dir, () => {})).toMatchObject({ outcome: 'skipped', tracked: true })
  const waited: string[] = []
  hearTreeNotices({ tell: () => {}, waits: (root) => waited.push(root) })
  /* Other test files in this process may have left projects of their own to hear; this one is heard once. */
  const mine = () => waited.filter((root) => root === dir)
  expect(mine()).toEqual([dir])
  /* Listening now: said as it happens. */
  migrateTree(dir, () => {})
  expect(mine()).toEqual([dir, dir])
})
