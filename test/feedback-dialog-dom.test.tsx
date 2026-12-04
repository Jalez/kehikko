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
    expect(out).toMatch(/\b3 pass/)
  }, 60_000)
}

let answer: () => Response
const posted: string[] = []

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let Feedback: typeof import('../src/canvas/Feedback.tsx')

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') posted.push(String(init.body))
    return answer()
  }) as typeof fetch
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
    return React.createElement(Feedback.FeedbackDialog, { feedback, module, name: 'Journeys', kehikko: null, epic: null })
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
