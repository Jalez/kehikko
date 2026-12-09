import { describe, expect, test } from 'bun:test'

/*
 * What the open project holds is read through ONE reader (`src/app/useHeld.ts`), and the latest read wins whatever
 * order the answers come back in. This is the root of the move race the space picker used to hold itself against: a
 * read that went out before a move and came back after it put back the tree from before the move. In a DOM of its own
 * process (the pattern of `space-finished-dom.test.tsx`).
 */
const inChild = process.env.USE_HELD_DOM === '1'
const DOM_TESTS = 5

if (!inChild) {
  test('the one reader of what a project holds, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, USE_HELD_DOM: '1' }, stdout: 'pipe', stderr: 'pipe' })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${DOM_TESTS} pass`))
  }, 60_000)
} else {
  describe('useHeld', async () => {
    const { GlobalRegistrator } = await import('@happy-dom/global-registrator')
    GlobalRegistrator.register()
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const React = await import('react')
    const { createRoot } = await import('react-dom/client')
    const act = React.act
    const { useHeld } = await import('../src/app/useHeld.ts')
    type Held = ReturnType<typeof useHeld>

    /* The host's answers, each released by the test when it chooses: the order they finish in is the test's. */
    const answers: { project: number; release(spaces: string[]): void }[] = []
    globalThis.fetch = ((url: string) => {
      const project = Number(new URL(url, 'http://h').searchParams.get('project'))
      return new Promise((done) => {
        answers.push({ project, release: (spaces) => done(Response.json({ holds: true, epics: [], spaces: spaces.map((id) => ({ id, name: id, children: [] })) })) })
      })
    }) as never

    async function mount() {
      answers.length = 0
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      const out: { current: Held | null } = { current: null }
      function Probe() {
        out.current = useHeld()
        return null
      }
      await act(async () => root.render(<Probe />))
      return { held: () => out.current!, done: () => (act(() => root.unmount()), host.remove()) }
    }
    const ids = (held: Held) => (held.held?.spaces ?? []).map((one) => one.id)
    const settle = () => act(async () => void (await new Promise((done) => setTimeout(done, 0))))

    test('an answer older than the latest read is dropped, whatever order they finish in', async () => {
      const view = await mount()
      let first: Promise<boolean> = Promise.resolve(false)
      let second: Promise<boolean> = Promise.resolve(false)
      await act(async () => {
        first = view.held().readHeld(1)
        second = view.held().readHeld(1)
      })
      /* The later read (after the move) lands first; the earlier one (before it) lands after, and is not kept. */
      answers[1]!.release(['methods'])
      await settle()
      answers[0]!.release(['methods', 'results'])
      await settle()
      expect(await second).toBe(true)
      expect(await first).toBe(false)
      expect(ids(view.held())).toEqual(['methods'])
      view.done()
    })

    test('what is held says its project, from whichever read was kept: a switch overtaken by a later read still holds the project', async () => {
      const view = await mount()
      expect(view.held().heldFor).toBeNull()
      let switched: Promise<boolean> = Promise.resolve(true)
      await act(async () => {
        /* The switch's own read, then the kehikot's read of the same project going out after it. */
        switched = view.held().readHeld(2)
        void view.held().readHeld(2)
      })
      answers[1]!.release(['b'])
      await settle()
      answers[0]!.release(['b'])
      await settle()
      expect(await switched).toBe(false)
      expect(view.held().heldFor).toBe(2)
      expect(ids(view.held())).toEqual(['b'])
      view.done()
    })

    test('a write the page makes itself drops a read still out', async () => {
      const view = await mount()
      let read: Promise<boolean> = Promise.resolve(false)
      await act(async () => {
        read = view.held().readHeld(1)
      })
      await act(async () => view.held().setHeld(null))
      answers[0]!.release(['old'])
      await settle()
      expect(await read).toBe(false)
      expect(view.held().held).toBeNull()
      view.done()
    })

    test('an answer no longer wanted (the page left the project) is not kept', async () => {
      const view = await mount()
      let read: Promise<boolean> = Promise.resolve(false)
      await act(async () => {
        read = view.held().readHeld(1, { still: () => false })
      })
      answers[0]!.release(['a'])
      await settle()
      expect(await read).toBe(false)
      expect(view.held().held).toBeNull()
      view.done()
    })

    test('a read that finds what the page has keeps the same object', async () => {
      const view = await mount()
      await act(async () => void view.held().readHeld(1))
      answers[0]!.release(['a'])
      await settle()
      const was = view.held().held
      await act(async () => void view.held().readHeld(1))
      answers[1]!.release(['a'])
      await settle()
      expect(view.held().held).toBe(was)
      view.done()
    })
  })
}
