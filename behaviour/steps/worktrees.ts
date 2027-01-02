import { mergedCleanup } from './mergedCleanup.ts'
import { worktreeCapacity } from './worktreeCapacity.ts'
/** `features/worktrees.feature`: a space's own worktree. */
import { expect } from 'bun:test'
import { realpathSync } from 'node:fs'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { WORKTREE_SAYS } from '../../src/shared/worktreeOnDemand.ts'
import { Agent } from '../harness/screens.ts'
import type { Kehikot } from '../harness/world.ts'

/** The folder and branch a `my_worktree` answer names. */
function folderAndBranch(said: string): { folder: string; branch: string } {
  const found = /: (.+), on the branch (\S+)\. Work only/.exec(said)
  expect(found, said).not.toBeNull()
  return { folder: found![1]!, branch: found![2]! }
}

async function conversationIn(w: Kehikot, space: string[]): Promise<Agent> {
  const agent = new Agent(w.host)
  await agent.must('set_my_place', { project: w.host.project, space })
  return agent
}

export const worktreesSteps = defineSteps<Kehikot>((define) => {
  define('the project is a git repository', async (w) => {
    const git = (...words: string[]) => Bun.$`git -C ${w.host.project} -c user.name=Someone -c user.email=someone@example.org ${words}`.quiet()
    await git('init', '-q', '-b', 'main')
    await git('add', '.')
    await git('commit', '-q', '-m', 'The project')
  })
  define('an agent conversation in Auth', async (w) => {
    w.kept.set('conversation', await conversationIn(w, ['auth']))
  })
  define('an agent conversation at Root', async (w) => {
    w.kept.set('conversation', await conversationIn(w, []))
  })
  define('it asks for its worktree', async (w) => {
    w.kept.set('first', await (w.kept.get('conversation') as Agent).call('my_worktree'))
  })
  define("it is given a folder outside the project, on a branch of Auth's own", (w) => {
    const answer = w.kept.get('first') as { text: string; failed: boolean }
    expect(answer.failed, answer.text).toBe(false)
    expect(answer.text).toStartWith('Made your space’s worktree')
    const { folder, branch } = folderAndBranch(answer.text)
    expect(folder.startsWith(`${w.host.project}/`)).toBe(false)
    expect(branch.toLowerCase()).toContain('auth')
    w.kept.set('worktree', { folder, branch })
  })
  define('the folder is a worktree of the project', async (w) => {
    const { folder, branch } = w.kept.get('worktree') as { folder: string; branch: string }
    const listed = await Bun.$`git -C ${w.host.project} worktree list --porcelain`.text()
    expect(listed).toContain(`worktree ${realpathSync(folder)}`)
    expect(listed).toContain(`branch refs/heads/${branch}`)
  })
  define('another conversation in Auth asks for its worktree', async (w) => {
    w.kept.set('second', await (await conversationIn(w, ['auth'])).must('my_worktree'))
  })
  define('it is given the same folder and branch', (w) => {
    const second = w.kept.get('second') as string
    expect(second).toStartWith('Your space’s worktree is there already')
    expect(folderAndBranch(second)).toEqual(w.kept.get('worktree') as { folder: string; branch: string })
  })
  define('it is told Root works in the project folder, and no worktree is made', async (w) => {
    const answer = w.kept.get('first') as { text: string; failed: boolean }
    expect(answer).toEqual({ text: WORKTREE_SAYS.root, failed: false })
    expect((await Bun.$`git -C ${w.host.project} worktree list --porcelain`.text()).match(/^worktree /gm)).toHaveLength(1)
  })
  define('automatic cleanup waits for external sessions and processes before reporting removal', async w => {
    await mergedCleanup(w.host.project)
  })
  define('capacity cleanup makes room only from clean, idle, merged worktrees of finished spaces', async w => {
    await worktreeCapacity(w.host.project)
  })
})
