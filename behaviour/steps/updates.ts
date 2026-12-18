/**
 * The update features: `features/on-screen-updates.feature` (a module on my screen), `features/session-updates.feature`
 * (an agent module) and `features/private-modules.feature` (a module from a private repository).
 */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { gitFraction, JobSteps } from '../../server/base/jobSteps.ts'
import { barValue } from '../../src/host/jobSteps.ts'
import { LEFT_ALONE_MS } from '../../src/shared/pageSpare.ts'
import { waitSaid } from '../../src/shared/autoUpdates.ts'
import { ID, downloadOf, type AgentModule, type OnScreen, type PrivateModule } from '../harness/updates.ts'

/** What both a module on my screen and an agent module say. */
export const updateSteps = defineSteps<OnScreen | AgentModule>((define) => {
  define('Kehikot finds a new version of it', (w) => w.found())
  define('it is updated', (w) => void expect(w.updated).toBe(true))
})

export const onScreenSteps = defineSteps<OnScreen>((define) => {
  define('the first download reading takes a few seconds during installs and updates', (w) => {
    for (const source of ['git', 'bundle'] as const) {
      for (const kind of ['install', 'update'] as const) {
        let now = 0
        const steps = new JobSteps({ now: () => now })
        const job = steps.begin(ID, 'Sample', kind)
        const read = () => barValue(steps.said()[ID]!)
        if (source === 'bundle') job.bundled()
        job.to(source === 'git' && kind === 'update' ? 'fetching' : 'cloning')
        const start = read()
        now = 2500
        const waiting = read()
        if (source === 'bundle') job.received(100_000, 1_000_000)
        else job.watch(gitFraction).output!('Receiving objects:  10% (10/100)\r')
        w.progress.push({ start, waiting, measured: read() })
      }
    }
  })
  define('each progress bar holds its place and then advances', (w) => {
    expect(w.progress).toHaveLength(4)
    for (const { start, waiting, measured } of w.progress) {
      expect(start).not.toBeNull()
      expect(waiting).toBe(start)
      expect(measured).toBeGreaterThan(start!)
    }
  })

  define('the module Sample on my screen', () => {})
  define('I leave it alone for a few minutes, and Kehikot looks again', async (w) => {
    w.now += LEFT_ALONE_MS
    await w.auto.look()
  })

  define('I have just used it, and it holds nothing unsaved', (w) => {
    w.use()
    w.unsaved = false
  })
  define('it is not updated, and I am told when it will be', (w) => {
    expect(w.updated).toBe(false)
    expect(waitSaid('Sample', w.auto.waiting(ID)!)).toBe('Sample updates once you have left it alone for a few minutes')
  })

  define('it is not updated, and I am told why', (w) => {
    expect(w.updated).toBe(false)
    expect(waitSaid('Sample', w.auto.waiting(ID)!)).toBe('Sample updates when you leave its kehikko: its page may hold something you have not saved')
  })
  define('I have typed in it and not saved', (w) => {
    w.use()
    w.unsaved = true
  })
  define('I have used it, and it does not say what it holds', (w) => w.use())
})

export const agentModuleSteps = defineSteps<AgentModule>((define) => {
  define('the agent module Sample on my screen, with no session in it', () => {})
  define('the agent module Sample on my screen, with 2 sessions, 1 of them in the middle of a turn', (w) => void (w.held = { sessions: 2, busy: 1 }))
  define('it is not updated, and I am told it waits for 1 of 2 sessions', (w) => {
    expect(w.updated).toBe(false)
    expect(waitSaid('Sample', w.auto.waiting(ID)!)).toBe('Sample updates as soon as its sessions are idle: 1 of 2 busy now')
  })
  define('that turn ends, and Kehikot looks again', async (w) => {
    w.held = { sessions: 2, busy: 0 }
    await w.auto.look()
  })
})

export const privateModuleSteps = defineSteps<PrivateModule>((define) => {
  define('the module Sample 1.0.0 is installed from a private repository', (w) => w.install('1.0.0'))
  define('Sample 1.1.0 is published there, with its download', (w) => void w.releases.set('v1.1.0', downloadOf('1.1.0')))
  define('Kehikot looks for updates', (w) => w.look())

  define('Sample is 1.1.0', (w) => {
    expect(w.done).toMatchObject({ ok: true, swapped: { to: 'v1.1.0' } })
    expect(w.running()).toContain('1.1.0')
  })

  define('Sample 1.1.0 needs a newer Kehikot than mine', (w) => void w.needs.set('v1.1.0', '2.900.0'))
  define('Sample is still 1.0.0', (w) => {
    expect(w.running()).toContain('1.0.0')
  })
  define('I am told 1.1.0 needs a newer Kehikot', (w) => {
    expect(w.found).toMatchObject({ release: { target: null, needsNewer: { tag: 'v1.1.0', protocol: '2.900.0' } } })
  })

  define('my GitHub CLI is not logged in', (w) => void (w.loggedIn = false))
  define('it goes on to install 1.1.0 from its source, with no wait', (w) => {
    expect(w.fromSource).toEqual(['v1.1.0'])
    expect(w.done && w.done.ok && w.done.waits).toBeFalsy()
  })
})
