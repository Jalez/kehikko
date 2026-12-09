import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'

/*
 * The "Feedback on <module>" dialog, in a DOM: when the server says no
 * repository is known for the module, the dialog says the server's sentence
 * — what the person can do — instead of promising an issue, and Send stays
 * off. A refusal that may pass (gh, the network) keeps the usual wording and
 * Send. In a process of its own for the reason `updates-panel.test.tsx` gives:
 * Radix decides at load whether it has a DOM.
 */

const inChild = process.env.FEEDBACK_DIALOG_DOM === '1'

if (!inChild) {
  test('the feedback dialog, rendered in a process of its own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, FEEDBACK_DIALOG_DOM: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(/\b11 pass/)
  }, 60_000)
}

let answer: (url: string, init?: RequestInit) => Response
const posted: string[] = []
const opened: string[] = []
const invoked: { cmd: string; payload?: unknown }[] = []

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let Feedback: typeof import('../src/canvas/Feedback.tsx')

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') posted.push(String(init.body))
    return answer(String(url), init)
  }) as typeof fetch
  window.open = ((url: string) => {
    opened.push(url)
    return null
  }) as typeof window.open
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  Feedback = await import('../src/canvas/Feedback.tsx')
})

afterAll(async () => {
  if (!inChild) return
  await GlobalRegistrator.unregister()
})

let unmount: (() => void) | null = null
afterEach(() => {
  if (!inChild) return
  unmount?.()
  unmount = null
  document.body.innerHTML = ''
  posted.length = 0
  opened.length = 0
  invoked.length = 0
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
})

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** The dialog as a container's Help menu opens it: the list read, then "new feedback…". */
async function openDialog(module: string) {
  function Harness() {
    const feedback = Feedback.useFeedback(module)
    React.useEffect(() => {
      feedback.opened(true)
      feedback.write(true)
    }, [])
    const frame = () => ({ x: 10.4, y: 40, width: 320, height: 240 })
    return React.createElement(
      React.Fragment,
      null,
      /* "new feedback…" pressed again, after the dialog was closed. */
      React.createElement('button', { 'data-testid': 'reopen', onClick: () => feedback.write(true) }),
      React.createElement(Feedback.FeedbackDialog, { feedback, module, name: 'Journeys', kehikko: null, space: null, frame }),
    )
  }
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(React.createElement(Harness)))
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  unmount = () => act(() => root.unmount())
}

async function typeTitle(text: string) {
  const input = document.querySelector<HTMLInputElement>('input[aria-label="title"]')!
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
  await act(async () => {
    setter.call(input, text)
    input.dispatchEvent(new window.Event('input', { bubbles: true }))
  })
}

const sendButton = () => [...document.querySelectorAll('button')].find((button) => /Send feedback/.test(button.textContent ?? ''))!
const dialogText = () => document.querySelector('[role="dialog"]')?.textContent ?? ''

const NOWHERE =
  'kehikot.thing is installed on this computer but is on no module list Kehikot keeps, so it is not known which repository its feedback belongs in. Ask its author where to send feedback, or add it under My modules from its repository so Kehikot knows where it lives.'

describe.skipIf(!inChild)('the Feedback dialog', () => {
test('no repository known: the dialog says why and what to do, and Send stays off', async () => {
  answer = () => json({ error: NOWHERE }, 409)
  await openDialog('kehikot.thing')
  expect(dialogText()).toContain('Feedback on Journeys')
  expect(document.querySelector('[data-testid="feedback-nowhere"]')?.textContent).toBe(NOWHERE)
  expect(dialogText()).not.toContain('This will be posted as a GitHub issue')
  await typeTitle('It broke')
  expect(sendButton().disabled).toBe(true)
  await act(async () => sendButton().click())
  expect(posted).toEqual([])
})

test('a repository known: the dialog names it, and Send goes once there is a title', async () => {
  answer = () => json({ repo: 'Jalez/kehikko-journeys', items: [] })
  await openDialog('kehikot.journeys')
  expect(dialogText()).toContain('This will be posted as a GitHub issue in')
  expect(dialogText()).toContain('Jalez/kehikko-journeys')
  expect(document.querySelector('[data-testid="feedback-nowhere"]')).toBeNull()
  await typeTitle('It broke')
  expect(sendButton().disabled).toBe(false)
})

test('a refusal that may pass (gh not logged in) keeps the usual wording and Send', async () => {
  answer = () => json({ error: 'GitHub CLI is not logged in: run `gh auth login`.' }, 502)
  await openDialog('kehikot.notes')
  expect(dialogText()).toContain("this module's repository")
  expect(document.querySelector('[data-testid="feedback-nowhere"]')).toBeNull()
  await typeTitle('It broke')
  expect(sendButton().disabled).toBe(false)
})
})

const LINES = [
  'Kehikot app: 0.40.1 · host 0.40.1 · protocol 2.120.0',
  'Module: kehikot.journeys 1.4.0 · protocol >=2.100 <3',
  'State: Journeys is answering.',
]

/** A host that lists, offers `lines` as diagnostics and files issue 4. */
function hostWith(lines: string[]) {
  return (url: string, init?: RequestInit) => {
    if (url.startsWith('/host/feedback/diagnostics')) return json({ lines })
    if (init?.method === 'POST') return json({ repo: 'Jalez/kehikko-journeys', item: { number: 4, title: 't', status: 'open', url: 'https://github.com/Jalez/kehikko-journeys/issues/4', updatedAt: 'x' } }, 201)
    return json({ repo: 'Jalez/kehikko-journeys', items: [] })
  }
}

const box = (label: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!
const press = (element: HTMLElement) => act(async () => element.click())
const settle = (ms = 20) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
const sentBody = () => JSON.parse(posted.at(-1)!) as Record<string, unknown>

/** A shell, as `__TAURI_INTERNALS__` is on the page inside the app: with or without the capture commands. */
function shell(capture: boolean) {
  ;(window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
    invoke: async (cmd: string, payload?: unknown) => {
      invoked.push({ cmd, payload })
      if (!capture) throw new Error(`Command ${cmd} not found`)
      if (cmd === 'capture_available') return { version: 1 }
      if (cmd === 'capture_region') return { png: btoa('\x89PNG fake') }
      throw new Error('unexpected')
    },
  }
}

describe.skipIf(!inChild)('diagnostics and a screenshot', () => {
  test('both are off by default, and the dialog says issues can be public', async () => {
    answer = hostWith(LINES)
    await openDialog('kehikot.journeys')
    expect(box('Add diagnostics').checked).toBe(false)
    expect(box('Add a screenshot of the module').checked).toBe(false)
    expect(dialogText()).toContain('GitHub issues in a public repository can be read by anyone')
    await typeTitle('It broke')
    await press(sendButton())
    expect(sentBody().diagnostics).toBeUndefined()
  })

  test('ticked, the exact lines are shown; a line removed is not sent', async () => {
    answer = hostWith(LINES)
    await openDialog('kehikot.journeys')
    await press(box('Add diagnostics'))
    await settle()
    const shown = [...document.querySelectorAll('[data-testid="feedback-diagnostics"] li span')].map((one) => one.textContent)
    expect(shown).toEqual(LINES)
    await press(document.querySelector<HTMLButtonElement>('button[aria-label="Remove line 2"]')!)
    await typeTitle('It broke')
    await press(sendButton())
    expect(sentBody().diagnostics).toEqual([LINES[0], LINES[2]])
  })

  test('a line that still holds a secret is refused on the page, and nothing is posted', async () => {
    answer = hostWith([...LINES, 'Host log: token=ghp_abcdefghijklmnopqrstuvwxyz0123456789'])
    await openDialog('kehikot.journeys')
    await press(box('Add diagnostics'))
    await settle()
    await typeTitle('It broke')
    await press(sendButton())
    expect(posted).toEqual([])
    expect(dialogText()).toContain('Line 4 of the diagnostics still holds a token, key or password, so nothing was sent.')
    /* Removing it lets it go. */
    await press(document.querySelector<HTMLButtonElement>('button[aria-label="Remove line 4"]')!)
    await press(sendButton())
    expect(sentBody().diagnostics).toEqual(LINES)
  })

  test('in a browser the screenshot is not available, and says why', async () => {
    answer = hostWith(LINES)
    await openDialog('kehikot.journeys')
    await settle()
    expect(box('Add a screenshot of the module').disabled).toBe(true)
    expect(document.querySelector('[data-testid="feedback-shot-unavailable"]')?.textContent).toContain('Not available in a browser')
  })

  test('in an app without the capture command it says this version cannot', async () => {
    shell(false)
    answer = hostWith(LINES)
    await openDialog('kehikot.journeys')
    await settle()
    expect(box('Add a screenshot of the module').disabled).toBe(true)
    expect(document.querySelector('[data-testid="feedback-shot-unavailable"]')?.textContent).toContain('Not available in this version of the Kehikot app')
    expect(invoked.map((one) => one.cmd)).toEqual(['capture_available'])
  })

  test('in an app that can: the container is taken, shown first, never posted, and the issue opens to paste it into', async () => {
    shell(true)
    answer = hostWith(LINES)
    await openDialog('kehikot.journeys')
    await settle()
    await press(box('Add a screenshot of the module'))
    await settle(400)
    expect(invoked.find((one) => one.cmd === 'capture_region')?.payload).toEqual({ x: 10, y: 40, width: 320, height: 240 })
    expect(document.querySelector<HTMLImageElement>('[data-testid="feedback-shot"] img')?.alt).toBe('Screenshot of the module')
    expect(dialogText()).toContain('It may show what is in your project.')
    await typeTitle('It broke')
    await press(sendButton())
    await settle()
    expect(Object.keys(sentBody()).sort()).toEqual(['body', 'kehikko', 'module', 'space', 'title'])
    expect(posted.join('')).not.toContain('PNG')
    expect(opened).toEqual(['https://github.com/Jalez/kehikko-journeys/issues/4'])
  })

  test('closed and opened again, what was ticked is off again', async () => {
    answer = hostWith(LINES)
    await openDialog('kehikot.journeys')
    await press(box('Add diagnostics'))
    await settle()
    const cancel = [...document.querySelectorAll('button')].find((button) => button.textContent === 'Cancel')!
    await press(cancel)
    await settle()
    await press(document.querySelector<HTMLButtonElement>('[data-testid="reopen"]')!)
    await settle()
    expect(box('Add diagnostics').checked).toBe(false)
    expect(document.querySelector('[data-testid="feedback-diagnostics"]')).toBeNull()
  })

  test('feedback on Kehikot itself offers neither', async () => {
    answer = hostWith(LINES)
    await openDialog('host')
    expect(document.querySelector('[data-testid="feedback-extras"]')).toBeNull()
  })
})
