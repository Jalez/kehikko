import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, beforeAll, expect, test } from 'bun:test'

/*
 * The mark an agent's `jump`, or a go from the Inbox, leaves on the kehikko,
 * drawn: who jumped the view or where the person came from, the step when that
 * is all that changed, Go back, and what of the way back is gone.
 *
 * In a process of its own, as the other DOM tests are: a global DOM is not
 * something to leave behind for the rest of the suite.
 */

const inChild = process.env.JUMP_MARK_DOM === '1'

if (!inChild) {
  test('the jump mark, in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, JUMP_MARK_DOM: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(/\b6 pass/)
  }, 60_000)
}

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let JumpMark: typeof import('../src/canvas/JumpMark.tsx').JumpMark
let markAfter: typeof import('../src/shared/jump.ts').markAfter
let goMark: typeof import('../src/shared/jump.ts').goMark

if (inChild) {
  beforeAll(async () => {
    GlobalRegistrator.register()
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    React = await import('react')
    act = React.act
    createRoot = (await import('react-dom/client')).createRoot
    JumpMark = (await import('../src/canvas/JumpMark.tsx')).JumpMark
    ;({ markAfter, goMark } = await import('../src/shared/jump.ts'))
  })
  afterAll(() => GlobalRegistrator.unregister())

  const draw = async (element: import('react').ReactElement) => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    await act(async () => root.render(element))
    return { host, done: () => act(async () => root.unmount()) }
  }

  const here = { project: 1, kehikko: 'main', epic: 'share', parts: ['auth'], step: 2 }
  /* The history's step before: where Go back goes, and what the mark says the person came from. */
  const from = { place: here, names: { project: 'Thesis', space: '<b>Share</b> › Auth', kehikko: 'Wide' } }

  test('says who jumped it, and Go back is its one press', async () => {
    const pressed: string[] = []
    const mark = markAfter(here, { project: 2, kehikko: 'draft', epic: 'thesis', parts: [], step: null })
    const { host, done } = await draw(<JumpMark mark={mark} back={from} onBack={() => pressed.push('back')} onClose={() => pressed.push('close')} />)
    const status = host.querySelector('[data-jump-mark]')!
    expect(status.getAttribute('role')).toBe('status')
    expect(status.textContent).toContain('Jumped here by an agent.')
    const back = host.querySelector<HTMLButtonElement>('[data-jump-back]')!
    expect(back.textContent).toBe('Go back')
    await act(async () => back.click())
    expect(pressed).toEqual(['back'])
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click())
    expect(pressed).toEqual(['back', 'close'])
    await done()
  })

  test('a step-only jump names the step, its title as text and never markup', async () => {
    const mark = markAfter(here, { ...here, step: 7 }, '<b>Cap</b> the rate')
    const { host, done } = await draw(<JumpMark mark={mark} onBack={() => {}} onClose={() => {}} />)
    expect(host.textContent).toContain('Moved to step 7 (<b>Cap</b> the rate) by an agent.')
    expect(host.querySelector('b')).toBeNull()
    await done()
  })

  const there = { project: 2, kehikko: 'draft', epic: 'thesis', parts: [], step: null }

  test('with no step before it in the history there is nothing to go back to, and no Go back', async () => {
    const { host, done } = await draw(<JumpMark mark={markAfter(here, there)} onBack={() => {}} onClose={() => {}} />)
    expect(host.querySelector('[data-jump-back]')).toBeNull()
    await done()
  })

  test('a go from the Inbox says where the person came from and why it stopped short, as text, in one mark with Go back', async () => {
    const mark = goMark(from, there, { note: 'Agent is not on Draft any more, so nothing is lit.' })!
    const { host, done } = await draw(<JumpMark mark={mark} back={from} onBack={() => {}} onClose={() => {}} />)
    expect(host.querySelectorAll('[data-jump-mark]')).toHaveLength(1)
    expect(host.textContent).toContain('Went here from the Inbox. You were at Thesis › <b>Share</b> › Auth · Wide, step 2.')
    expect(host.querySelector('[data-jump-note]')!.textContent).toBe('Agent is not on Draft any more, so nothing is lit.')
    expect(host.querySelector('b')).toBeNull()
    /* A button, in the Tab order. */
    const back = host.querySelector<HTMLButtonElement>('button[data-jump-back]')!
    expect(back.tabIndex).toBe(0)
    expect(back.disabled).toBe(false)
    await done()
  })

  test('what of the way back is gone is said; with none of it left there is no Go back, and the close stays', async () => {
    const mark = goMark(from, there)!
    const part = await draw(<JumpMark mark={mark} back={from} gone={{ words: 'The kehikko Wide is gone; Go back returns to the rest.', target: here }} onBack={() => {}} onClose={() => {}} />)
    expect(part.host.querySelector('[data-jump-gone]')!.textContent).toBe('The kehikko Wide is gone; Go back returns to the rest.')
    expect(part.host.querySelector('[data-jump-back]')).not.toBeNull()
    await part.done()
    const none = await draw(<JumpMark mark={mark} back={from} gone={{ words: 'Thesis is no longer a project here, so there is no going back.', target: null }} onBack={() => {}} onClose={() => {}} />)
    expect(none.host.textContent).toContain('no longer a project here')
    expect(none.host.querySelector('[data-jump-back]')).toBeNull()
    expect(none.host.querySelector('[aria-label="Close"]')).not.toBeNull()
    await none.done()
  })

  test('no mark, nothing drawn', async () => {
    const { host, done } = await draw(<JumpMark mark={null} onBack={() => {}} onClose={() => {}} />)
    expect(host.innerHTML).toBe('')
    await done()
  })
}
