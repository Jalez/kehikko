import { expect } from 'bun:test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { MergedWorktrees } from '../../server/projects/clearMerged.ts'
import type { Project } from '../../server/projects/projects.ts'
import { claudeFolders, inUse } from '../../server/projects/worktreeUse.ts'

export async function mergedCleanup(scratch: string) {
  const folder = process.cwd()
  const records = await mkdtemp(join(scratch, 'sessions-'))
  const record = join(records, process.pid + '.json')
  await writeFile(record, JSON.stringify({ pid: process.pid, cwd: join(folder, 'server'), background: true }))
  const head = 'a'.repeat(40)
  const tree = { folder, branch: 'fix', locked: null, bare: false, gone: false, main: false, head }
  const loose = { ...tree, folder: folder + '-external', branch: 'external' }
  const remote = { host: 'github.com', repo: 'org/repo' }
  let now = 0
  let cwd = folder + '-other'
  const commands: string[] = []
  const notices: string[][] = []
  const logs: string[] = []
  const desk = new MergedWorktrees({
    now: () => now,
    projectById: () => ({ id: 1, uid: 'one', path: '/main' }) as Project,
    worktreesOf: async () => ({
      project: '/main', own: '/main', owned: [{ folder, space: 'auth', repository: '.', branch: 'fix' }], sessions: [],
      repositories: [{ name: 'repo', key: '.', remotes: [remote], worktrees: [{ ...tree, main: true, folder: '/main', branch: 'main' }, tree, loose] }],
      changes: [{ ...remote, ref: '#1', number: 1, state: 'merged', branch: 'fix', spaces: [] }, { ...remote, ref: '#2', number: 2, state: 'merged', branch: 'external', spaces: [] }],
    }),
    clearing: () => ({
      inUse: dir => inUse(dir, () => claudeFolders(records), async () => [cwd]),
      pull: async () => ({ state: 'merged', head }),
      git: async (_, args) => {
        commands.push(args.join(' '))
        const out = args[0] === 'symbolic-ref' ? 'refs/remotes/origin/main' : args.at(-1) === 'HEAD' ? head : ''
        return { code: 0, out, err: '', bytes: new Uint8Array() }
      },
    }),
    removed: (_, folders) => notices.push(folders),
    log: line => logs.push(line),
  })
  await desk.clear(1)
  now = 12_000
  await desk.clear(1)
  expect(commands).toEqual([])
  const later = async () => {
    expect(await desk.clear(1)).toEqual([])
    now += 601_000
    return (await desk.clear(1))[0]
  }
  expect(await later()).toMatchObject({ why: 'busy' })
  await writeFile(record, '{')
  expect(await later()).toMatchObject({ why: 'unread' })
  await writeFile(record, JSON.stringify({ pid: process.pid, cwd: records }))
  cwd = folder + '/server/projects'
  expect(await later()).toMatchObject({ why: 'busy' })
  expect(commands.some(line => line.startsWith('worktree'))).toBe(false)
  expect(logs).toEqual([])
  expect(notices).toEqual([])
  cwd = folder + '-other'
  // A stale record of a process that has exited does not hold a worktree forever.
  await writeFile(record, JSON.stringify({ pid: 2147483647, cwd: folder }))
  expect(await later()).toMatchObject({ outcome: 'removed' })
  expect(commands).toContain('worktree remove ' + folder)
  expect(notices).toEqual([[folder]])
  expect(commands).not.toContain('worktree remove ' + loose.folder)
}
