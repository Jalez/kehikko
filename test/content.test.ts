import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CONTENT_HOST, CONTENT_STEPS, LIMITS, contentSignalSchema, contentStamp, kehikotDir } from 'kehikot-module-protocol'

import { answer } from '../server/answers/answers.ts'
import { CONTENT_QUIET_MS, Contents, ContentWatch, folderSource, stepsAreKeptBy } from '../server/projects/content.ts'
import { epicsDir, stateDir } from '../server/base/hostData.ts'
import { Wakes, type News } from '../server/page/wake.ts'
import { toWireContext, whileFrozen, type WireExtras } from '../src/host/context.ts'

/**
 * What tells a container that the material it shows has changed.
 *
 * The case all of this is for: a person watching a canvas while an agent adds
 * a ref to a journey step. The step is written by the module's own server
 * process, into a file in the project, and before this nothing told anybody.
 */

describe('what the host keeps about what changed', () => {
  test('the last change per source and epic, told whole each time', () => {
    const told: unknown[] = []
    const contents = new Contents({ told: (root, changes) => told.push([root, changes.length]) })
    contents.announce('/p', CONTENT_HOST, 'x')
    contents.announce('/p', 'kehikot.journeys', 'x')
    contents.announce('/p', CONTENT_HOST, 'x')
    /* Journeys provides steps: its change is also `steps` (protocol 2.21.0). */
    expect(contents.of('/p').map((one) => `${one.source} ${one.epic}`)).toEqual(['kehikot.journeys x', 'steps x', 'host x'])
    expect(told).toEqual([['/p', 1], ['/p', 3], ['/p', 3]])
    expect(contents.of('/elsewhere')).toEqual([])
  })

  test('two changes inside one millisecond are still two', () => {
    const contents = new Contents({ now: () => new Date('2026-10-06T10:00:00.000Z') })
    const about = { sources: [CONTENT_HOST], epic: 'x' }
    const first = contentStamp(contents.announce('/p', CONTENT_HOST, 'x'), about)
    const second = contentStamp(contents.announce('/p', CONTENT_HOST, 'x'), about)
    expect(second).not.toBe(first)
  })

  test('it stays inside what the protocol will carry, newest kept', () => {
    const contents = new Contents()
    for (let i = 0; i <= LIMITS.CONTENT; i += 1) contents.announce('/p', CONTENT_HOST, `e-${i}`)
    const kept = contents.of('/p')
    expect(contentSignalSchema.safeParse(kept).success).toBe(true)
    expect(kept.some((one) => one.epic === 'e-0')).toBe(false)
    expect(kept.at(-1)?.epic).toBe(`e-${LIMITS.CONTENT}`)
  })
})

/**
 * This host answers an epic's steps out of the Journeys module's file. So a
 * step saved there changes what `steps.list` and `epic.get` say, with nothing
 * of the host's own written — and a module listening only for the host's
 * epics would go on showing the steps from before.
 */
describe('a change to the journeys is a change to the steps this host answers with', () => {
  const hostOnly = { sources: [CONTENT_HOST], epic: 'x' }

  test('a module listening for the host’s epics re-asks when Journeys saves a step', () => {
    const contents = new Contents()
    const before = contentStamp(contents.of('/p'), hostOnly)
    const after = contentStamp(contents.announce('/p', 'kehikot.journeys', 'x'), hostOnly)
    expect(after).not.toBe(before)
    /* Under three names: it is the module's change, the host's answer moved, and so did an epic's steps (2.21.0). */
    expect(contents.of('/p').map((one) => `${one.source} ${one.epic}`).sort()).toEqual(['host x', 'kehikot.journeys x', 'steps x'])
  })

  test('and when the file moved without anybody saying which journey, for whichever epic is open', () => {
    const contents = new Contents()
    const after = contentStamp(contents.announce('/p', 'kehikot.journeys', null), hostOnly)
    expect(after).toContain(`${CONTENT_HOST} *`)
    expect(contentStamp(contents.of('/p'), { sources: [CONTENT_HOST], epic: 'another-epic' })).toBe(after)
  })

  test('it is one telling, not two', () => {
    const told: number[] = []
    const contents = new Contents({ told: (_root, changes) => void told.push(changes.length) })
    contents.announce('/p', 'kehikot.journeys', 'x')
    expect(told).toEqual([3])
  })

  test('a step saved for one epic does not move a module showing another', () => {
    const contents = new Contents()
    const other = { sources: [CONTENT_HOST], epic: 'y' }
    const before = contentStamp(contents.of('/p'), other)
    expect(contentStamp(contents.announce('/p', 'kehikot.journeys', 'x'), other)).toBe(before)
  })

  test('every save moves it again, even two in one millisecond', () => {
    const contents = new Contents({ now: () => new Date('2026-10-07T10:00:00.000Z') })
    const first = contentStamp(contents.announce('/p', 'kehikot.journeys', 'x'), hostOnly)
    const second = contentStamp(contents.announce('/p', 'kehikot.journeys', 'x'), hostOnly)
    expect(second).not.toBe(first)
  })

  test('Journeys keeps the steps, and its announcement is the host’s', () => {
    expect(stepsAreKeptBy('kehikot.journeys')).toBe(true)
    const contents = new Contents()
    contents.announce('/p', 'kehikot.journeys', 'x')
    expect(contents.of('/p').some((one) => one.source === CONTENT_HOST && one.epic === 'x')).toBe(true)
  })

  test('no other module’s change is the host’s', () => {
    for (const source of ['kehikot.notes', 'kehikot.checklist', 'kehikot.journeys-extra', CONTENT_HOST]) {
      expect(stepsAreKeptBy(source)).toBe(false)
    }
    const contents = new Contents()
    contents.announce('/p', 'kehikot.notes', 'x')
    expect(contents.of('/p').map((one) => one.source)).toEqual(['kehikot.notes'])
  })

  test('it stays inside what the protocol will carry', () => {
    const contents = new Contents()
    for (let i = 0; i <= LIMITS.CONTENT; i += 1) contents.announce('/p', 'kehikot.journeys', `e-${i}`)
    expect(contentSignalSchema.safeParse(contents.of('/p')).success).toBe(true)
    expect(contents.of('/p').at(-1)).toMatchObject({ source: CONTENT_STEPS, epic: `e-${LIMITS.CONTENT}` })
    expect(contents.of('/p').some((one) => one.source === CONTENT_HOST && one.epic === `e-${LIMITS.CONTENT}`)).toBe(true)
  })
})

/**
 * Protocol 2.21.0: any module that provides steps publishes them, and a reader
 * of `steps.list` follows `CONTENT_STEPS` rather than naming every provider.
 */
describe('a change by any steps provider is a change of the steps', () => {
  const steps = { sources: [CONTENT_STEPS], epic: 'x' }

  test('a module that says it provides steps is announced as steps, and as the host’s', () => {
    const contents = new Contents({ providesSteps: (source) => source === 'kehikot.planner' })
    const before = contentStamp(contents.of('/p'), steps)
    contents.announce('/p', 'kehikot.planner', 'x')
    expect(contentStamp(contents.of('/p'), steps)).not.toBe(before)
    expect(contents.of('/p').map((one) => one.source).sort()).toEqual([CONTENT_HOST, 'kehikot.planner', CONTENT_STEPS].sort())
    /* Journeys is read from its manifest then, like anybody: here it says nothing. */
    contents.announce('/p', 'kehikot.journeys', 'y')
    expect(contents.of('/p').filter((one) => one.epic === 'y').map((one) => one.source)).toEqual(['kehikot.journeys'])
  })

  test('a module that does not is its own change only, unless its steps.json moved', () => {
    const contents = new Contents({ providesSteps: () => false })
    contents.announce('/p', 'kehikot.notes', 'x')
    expect(contents.of('/p').map((one) => one.source)).toEqual(['kehikot.notes'])
    contents.announce('/p', 'kehikot.notes', null, { steps: true })
    expect(contents.of('/p').filter((one) => one.epic === null).map((one) => one.source).sort()).toEqual([CONTENT_HOST, 'kehikot.notes', CONTENT_STEPS].sort())
  })
})

describe('a module reporting its own write', () => {
  const known = (id: string) => id === 'kehikot.journeys'

  test('is announced under the name of the module that asked', () => {
    const reports: unknown[] = []
    const report = (module: string, root: string, epic: string | null) => void reports.push([module, root, epic])
    const said = answer('kehikot.journeys', 'content.changed', { epic: 'x' }, { knownModule: known, root: '/p', report })
    expect(said.ok).toBe(true)
    answer('kehikot.journeys', 'content.changed', {}, { knownModule: known, root: '/p', report })
    expect(reports).toEqual([['kehikot.journeys', '/p', 'x'], ['kehikot.journeys', '/p', null]])
  })

  test('a source it names for itself is not taken', () => {
    const reports: unknown[] = []
    answer('kehikot.journeys', 'content.changed', { epic: 'x', source: 'host' }, { knownModule: known, root: '/p', report: (module) => void reports.push(module) })
    expect(reports).toEqual(['kehikot.journeys'])
  })

  test('standing in no project, it is refused rather than told to nobody', () => {
    const said = answer('kehikot.journeys', 'content.changed', {}, { knownModule: known, report: () => {} })
    expect(said.ok).toBe(false)
  })

  test('and a host given nobody to tell says so', () => {
    expect(answer('kehikot.journeys', 'content.changed', {}, { knownModule: known, root: '/p' }).ok).toBe(false)
  })
})

describe('the news on the stream', () => {
  test('carries the project and the list, and nothing of the material', () => {
    const wakes = new Wakes()
    const heard: News[] = []
    wakes.listen((news) => heard.push(news))
    const changes = new Contents().announce('/p', 'kehikot.journeys', 'x')
    wakes.contentChanged(3, changes)
    /* `topics` (protocol 2.179.0): the revision of each source that moved, and nothing of the material. */
    expect(heard).toEqual([{ content: 3, changes, topics: expect.any(Object) }])
    expect(Object.values((heard[0] as { topics: Record<string, string> }).topics).every((one) => /^[A-Za-z0-9_-]+\.\d+$/.test(one))).toBe(true)
  })
})

describe('the context a container is sent', () => {
  const project = { id: 1, name: 'P', path: '/p' }
  const subject = { epic: 'x', project } as unknown as Parameters<typeof toWireContext>[0]
  const wire = (content: WireExtras['content']) =>
    toWireContext(subject, 'light', { content })

  test('says what changed', () => {
    const changes = new Contents().announce('/p', CONTENT_HOST, 'x')
    expect(wire(changes).content).toEqual(changes)
    expect(wire([]).content).toEqual([])
  })

  test('a pinned container still hears that its epic was rewritten', () => {
    const contents = new Contents()
    const held = wire([])
    expect(whileFrozen(held, wire([]))).toBeNull()
    const told = wire(contents.announce('/p', CONTENT_HOST, 'x'))
    expect(whileFrozen(held, told)?.content).toEqual(told.content)
  })
})

describe('a project’s .kehikot, watched', () => {
  const made: string[] = []
  const watches: ContentWatch[] = []
  afterEach(() => {
    for (const watch of watches.splice(0)) watch.close()
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  /* How long a test waits for the watcher before it says what it heard: a ceiling, not a pace,
     inside the test runner's own five seconds. Every wait below ends when the watcher has spoken. */
  const CEILING = 4000

  /*
   * What the watcher said, and two waits on it.
   *
   * `told()`: everything written before now has been told. The watcher's events arrive in the order
   * the writes were made, and every announcement waits the same quiet time after its source's last
   * event, so a write to a folder of its own — the mark — made after the writes a test is about is
   * announced after every announcement they cause: when the mark is heard, the rest has been said,
   * or never will be. Under load it waits longer, and a second announcement of a burst cannot
   * arrive after the test has looked.
   *
   * `armed()`: the watcher hears writes. Bun's watcher on macOS restarts the stream it reads when
   * any watcher in the process opens or closes, and a write in that moment is never reported —
   * measured: about one in forty, right after `watch` and right after ANOTHER watcher closed. So a
   * test first writes the mark, again each time it goes unheard, until it is heard; only then are
   * the writes it is about made. That is waiting for the watcher to be live, not repeating what
   * is asserted.
   *
   * The quiet time is the host's own (`CONTENT_QUIET_MS`). A shorter one in a test is shorter than
   * the platform's batching: macOS hands a burst written in one moment over in two deliveries
   * about 50 ms apart, and a 40 ms quiet made that two announcements.
   */
  async function project(folders: string[] = []) {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-content-')))
    made.push(root)
    const journeys = join(kehikotDir(root)!, 'journeys')
    const mark = join(kehikotDir(root)!, 'mark')
    /* Every folder a test writes in is there before the watcher is: a folder made while it
       watches is a second thing to be told, on Linux a watch added after the fact. */
    const more = folders.map((name) => join(kehikotDir(root)!, name))
    for (const dir of [journeys, mark, epicsDir(root), stateDir(root), ...more]) mkdirSync(dir, { recursive: true })
    writeFileSync(join(epicsDir(root), 'x.json'), '{"title":"X"}\n')
    const heard: string[] = []
    let states = 0
    let marks = 0
    let written = 0
    let marked = () => {}
    const watch = new ContentWatch({
      changed: (_root, source, epic, said) => {
        if (source === 'kehikot.mark') return void ((marks += 1), marked())
        heard.push(`${source} ${epic ?? '*'}${said?.steps ? ' steps' : ''}`)
      },
      stateChanged: () => void (states += 1),
    })
    watches.push(watch)
    watch.watching([root])
    const markHeard = (within: number) =>
      new Promise<boolean>((done) => {
        const want = marks + 1
        const late = setTimeout(() => done(false), within)
        marked = () => {
          if (marks < want) return
          clearTimeout(late)
          done(true)
        }
        writeFileSync(join(mark, 'mark.json'), `${(written += 1)}\n`)
      })
    const told = async () => {
      if (!(await markHeard(CEILING))) throw new Error(`the watcher said nothing of the mark in ${CEILING} ms; heard ${JSON.stringify(heard)}`)
    }
    const armed = async () => {
      const until = Date.now() + CEILING
      while (!(await markHeard(CONTENT_QUIET_MS * 3))) {
        if (Date.now() > until) throw new Error(`the watcher never heard a write in ${CEILING} ms`)
      }
    }
    /* Armed, and whatever it reports of the folders made before it was (macOS tells of those too,
       a moment late) is behind it. */
    await armed()
    await told()
    heard.length = 0
    states = 0
    return { root, journeys, heard, watch, told, armed, states: () => states }
  }

  test('a module’s file written by its own server is announced as that module’s', async () => {
    const one = await project()
    writeFileSync(join(one.journeys, 'journeys.json'), '{"steps":[1]}\n')
    await one.told()
    expect(one.heard).toEqual(['kehikot.journeys *'])
  })

  /* Protocol 2.136.0, the tree: a module's folder in a space at any depth, and Root's, is that module's — never the
     folder the path starts with (`spaces`, `modules`). One rule at every depth. */
  for (const [label, ids] of [['Root', []], ['depth 1', ['app']], ['depth 3', ['app', 'auth', 'login']]] as const) {
    test(`${label}: a module’s file in the tree is announced as that module’s`, async () => {
      const space = ids.flatMap((id) => ['spaces', id])
      const one = await project([join(...space, 'modules', 'journeys')])
      writeFileSync(join(kehikotDir(one.root)!, ...space, 'modules', 'journeys', 'journeys.json'), '{"steps":[3]}\n')
      await one.told()
      expect(one.heard).toEqual(['kehikot.journeys *'])
    })
  }

  test('a module’s steps.json moving is said to be its steps (protocol 2.21.0)', async () => {
    const one = await project(['planner'])
    const planner = join(kehikotDir(one.root)!, 'planner')
    writeFileSync(join(planner, 'steps.json'), '{"epics":{}}\n')
    writeFileSync(join(planner, 'notes.json'), '{}\n')
    await one.told()
    expect(one.heard).toEqual(['kehikot.planner * steps'])
  })

  test('a burst is one announcement', async () => {
    const one = await project()
    for (let i = 0; i < 5; i += 1) writeFileSync(join(one.journeys, 'journeys.json'), `{"steps":[${i}]}\n`)
    writeFileSync(join(one.journeys, 'journeys.json.tmp'), 'half')
    await one.told()
    expect(one.heard).toEqual(['kehikot.journeys *'])
  })

  test('an epic edited from outside is announced as the host’s, for that epic', async () => {
    const one = await project()
    writeFileSync(join(epicsDir(one.root), 'x.json'), '{"title":"X, rewritten"}\n')
    await one.told()
    expect(one.heard).toEqual(['host x'])
  })

  test('an epic rewritten with what it already held says nothing', async () => {
    const one = await project()
    writeFileSync(join(epicsDir(one.root), 'x.json'), '{"title":"X"}\n')
    await one.told()
    expect(one.heard).toEqual([])
  })

  test('the host does not hear its own write', async () => {
    const one = await project()
    const file = join(epicsDir(one.root), 'x.json')
    writeFileSync(file, '{"title":"Retitled by the host"}\n')
    one.watch.noted(one.root, file)
    await one.told()
    expect(one.heard).toEqual([])
  })

  test('a write a module already reported is not announced a second time', async () => {
    const one = await project()
    writeFileSync(join(one.journeys, 'journeys.json'), '{"steps":[2]}\n')
    one.watch.reported(one.root, 'kehikot.journeys')
    await one.told()
    expect(one.heard).toEqual([])
  })

  test('state rewritten from outside is the tracker’s news, not content', async () => {
    const one = await project()
    writeFileSync(join(stateDir(one.root), 'x.json'), '{"issues":{}}\n')
    await one.told()
    expect(one.states()).toBe(1)
    expect(one.heard).toEqual([])
  })

  test('the host’s own bookkeeping beside its epics is nobody’s content', async () => {
    const one = await project()
    writeFileSync(join(kehikotDir(one.root)!, 'host', 'tracker-reading.json'), '{}\n')
    writeFileSync(join(kehikotDir(one.root)!, 'host', 'dispositions.json'), '[]\n')
    await one.told()
    expect(one.heard).toEqual([])
    expect(one.states()).toBe(0)
  })

  test('a project nobody has open any more is not watched', async () => {
    const one = await project()
    const open = await project()
    one.watch.watching([])
    expect(one.watch.roots).toEqual([])
    /* Closing a watcher restarts the other's stream (see `armed`). */
    await open.armed()
    /* The same write in a project still open, in the same moment, is told: by then the closed
       one would have been too. */
    writeFileSync(join(one.journeys, 'journeys.json'), '{"steps":[3]}\n')
    writeFileSync(join(open.journeys, 'journeys.json'), '{"steps":[3]}\n')
    await open.told()
    expect(open.heard).toEqual(['kehikot.journeys *'])
    expect(one.heard).toEqual([])
  })

  test('a folder is its module’s, named the way a module is', () => {
    expect(folderSource('journeys')).toBe('kehikot.journeys')
    expect(folderSource('Not A Folder')).toBeNull()
  })
})
