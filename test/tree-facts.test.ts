import { describe, expect, test } from 'bun:test'

import { treeFacts } from '../server/git/ownCheckout.ts'
import type { GitRan, OwnGit } from '../server/git/ownGit.ts'

/**
 * A partial clone without its files reads the same whichever git there is. git 2.45 and later print an unknown
 * size (`-`) for a blob it has not got; git 2.43 (Ubuntu 24.04, bee) stops at it instead, with "could not fetch
 * … from promisor remote", and Kehikot said "git could not say what is in it" where a Mac said "partial clone".
 */

const ran = (over: Partial<GitRan>): GitRan => ({ code: 0, out: '', bytes: new Uint8Array(), err: '', ...over })
const LISTED = '100644 blob 1111111111111111111111111111111111111111\ta.md\0'

function olderGit(): { git: OwnGit; asked: string[][] } {
  const asked: string[][] = []
  const git: OwnGit = async (_folder, args) => {
    asked.push([...args])
    if (args[0] === 'ls-tree' && args.includes('-l')) {
      return ran({ code: 128, err: 'warning: lazy fetching disabled; some objects may not be available\nfatal: could not fetch 1111111111111111111111111111111111111111 from promisor remote\n' })
    }
    if (args[0] === 'ls-tree') return ran({ out: LISTED })
    if (args[0] === 'config') return ran({ code: 1 })
    return ran({})
  }
  return { git, asked }
}

describe('a partial clone on an older git', () => {
  test('is a partial clone, as on a newer one: no bytes, the files still listed, nothing fetched', async () => {
    const { git, asked } = olderGit()
    const said = await treeFacts(git, '/repo', 'HEAD')
    expect(said).toMatchObject({ ok: true, facts: { bytes: null, submodules: 0, sparse: false } })
    expect(asked.filter((one) => one[0] === 'ls-tree')).toEqual([
      ['ls-tree', '-r', '-l', '-z', '--full-tree', 'HEAD'],
      ['ls-tree', '-r', '-z', '--full-tree', 'HEAD'],
    ])
  })

  test('any other failure of git is still said as one', async () => {
    const git: OwnGit = async () => ran({ code: 128, err: 'fatal: not a tree object\n' })
    expect(await treeFacts(git, '/repo', 'HEAD')).toEqual({ ok: false, why: expect.stringContaining('git could not say what is in it') })
  })
})
