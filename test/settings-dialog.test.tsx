import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'

import { DEFAULT_SETTINGS, type SettingsAnswer } from '../src/shared/agentSettings.ts'
import { forgetEveryRead } from '../src/host/hostRead.ts'
import { DEFAULT_NOTICES } from '../src/shared/trackerNotices.ts'

/*
 * Settings and the one-time question, rendered. In a process of its own for
 * the reason `header-menus.test.tsx` gives (Radix decides at load whether it
 * has a DOM).
 */

const inChild = process.env.SETTINGS_DIALOG_DOM === '1'
const TESTS = 25

if (!inChild) {
  test('the settings windows, rendered in a process of their own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, SETTINGS_DIALOG_DOM: '1' },
      stdout: 'pipe',
      stderr: 'pipe',
    })
    const out = `${run.stdout.toString()}${run.stderr.toString()}`
    if (run.exitCode !== 0) console.error(out)
    expect(run.exitCode).toBe(0)
    expect(out).toMatch(new RegExp(`\\b${TESTS} pass`))
  }, 60_000)
}

let React: typeof import('react')
let act: typeof import('react').act
let createRoot: typeof import('react-dom/client').createRoot
let Settings: typeof import('../src/canvas/Settings.tsx')
let Tools: typeof import('../src/canvas/Tools.tsx')
let Bar: typeof import('../src/canvas/Bar.tsx')
let AgentSettings: typeof import('../src/shared/agentSettings.ts')
let OpenSettings: typeof import('../src/host/openSettings.ts')
let TrackerReading: typeof import('../src/canvas/TrackerReading.tsx')

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  Settings = await import('../src/canvas/Settings.tsx')
  Tools = await import('../src/canvas/Tools.tsx')
  Bar = await import('../src/canvas/Bar.tsx')
  AgentSettings = await import('../src/shared/agentSettings.ts')
  OpenSettings = await import('../src/host/openSettings.ts')
  TrackerReading = await import('../src/canvas/TrackerReading.tsx')
})

afterAll(async () => {
  if (!inChild) return
  await GlobalRegistrator.unregister()
})

let unmount: (() => void) | null = null
afterEach(() => {
  if (!inChild) return
  act(() => unmount?.())
  unmount = null
  /* What the page read once per load is read again by the next test's page. */
  forgetEveryRead()
  document.body.innerHTML = ''
})

function answer(over: Partial<SettingsAnswer> = {}): SettingsAnswer {
  return {
    ok: true,
    settings: { ...DEFAULT_SETTINGS, asked: true, tools: { auto: true, except: ['kehikot.notes'] } },
    status: {
      at: 1,
      running: false,
      problems: ['The /mine skill from Claude was changed by you, so Kehikot does not update it.'],
      modules: [
        { id: 'kehikko', name: 'Kehikot', tools: 'connected', skills: [], answering: true },
        { id: 'kehikot.browser', name: 'Browser', tools: 'connected', skills: [], answering: false },
        { id: 'kehikot.notes', name: 'Notes', tools: 'excepted', skills: [], answering: true },
        { id: 'kehikot.claude', name: 'Claude', tools: null, skills: [{ name: 'kehikot-here', state: 'installed' }, { name: 'mine', state: 'edited' }], answering: true },
      ],
    },
    hook: { file: '/scratch/.claude/settings.json', on: false },
    skillsAt: '/scratch/.claude/skills',
    ...over,
  }
}

async function render(node: React.ReactNode) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(node))
  await act(async () => {})
  unmount = () => root.unmount()
}

const switches = (root: ParentNode = document) => [...root.querySelectorAll<HTMLButtonElement>('[role="switch"]')]
const on = (one: Element) => one.getAttribute('aria-checked') === 'true'
/** What a reader is told a switch is: its label, or its aria-label. */
const named = (one: Element) => one.getAttribute('aria-label') ?? (one.id ? document.querySelector(`label[for="${one.id}"]`)?.textContent : null) ?? ''
/* Radix's tab activates on a press of the main button, not on `click`. */
const pressTab = (one: Element) => one.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))

const button = (text: string) => [...document.querySelectorAll('button')].find((one) => one.textContent?.trim() === text) as HTMLButtonElement

test('no Agents tab, no one-time question: the agent setup is the agent module’s own setting', async () => {
  if (!inChild) return
  const saved: unknown[] = []
  const save = async (change: unknown) => {
    saved.push(change)
    return answer()
  }
  /* A machine that never answered the old question is not asked it. */
  await render(<Settings.AgentSettingsHost load={async () => answer({ settings: DEFAULT_SETTINGS })} save={save as typeof Settings.postSettings} />)
  expect(document.querySelector('[data-first-question]')).toBeNull()
  expect(saved).toEqual([])
  expect(AgentSettings.SETTINGS_SECTIONS).not.toContain('agents' as never)
  expect('PROVIDERS' in AgentSettings).toBe(false)
  expect('FIRST_QUESTION' in AgentSettings).toBe(false)
  expect('FirstQuestion' in Settings).toBe(false)
})

test('Settings: a section nav, tools and skills with status in words, who holds the choice, exceptions, and the start hook read only', async () => {
  if (!inChild) return
  const saved: unknown[] = []
  const held = { module: 'kehikot.agent', name: 'Agent', program: 'Agent CLI' }
  await render(
    <Settings.SettingsDialog
      open
      onOpenChange={() => {}}
      load={async () => answer({ setup: held })}
      save={(async (change: unknown) => {
        saved.push(change)
        return answer({ setup: held })
      }) as typeof Settings.postSettings}
    />,
  )
  const body = document.querySelector('[data-settings]')!
  /* The nav: one tab per page under its scope, the first chosen; no Agents tab any more. */
  const tabs = [...body.querySelectorAll('[role="tab"]')]
  expect(tabs.map((one) => one.textContent)).toEqual(['Module tools1 left alone', 'Skills', 'Conversations', 'Modules', 'Development', 'Appearance', 'About'])
  expect([...body.querySelectorAll('[data-settings-scope]')].map((one) => one.getAttribute('data-settings-scope'))).toEqual(['app'])
  expect(body.querySelector('[data-section="agents"]')).toBeNull()
  expect(body.querySelector('[role="tablist"]')!.getAttribute('aria-orientation')).toBe('vertical')
  expect(tabs[0]!.getAttribute('aria-selected')).toBe('true')
  for (const heading of ['Module tools', 'Skills', 'Conversations started outside Kehikot', 'About']) {
    expect([...body.querySelectorAll('h3')].map((one) => one.textContent)).toContain(heading)
  }
  expect([...body.querySelectorAll('h3')].map((one) => one.textContent)).not.toContain('Agents')
  expect(body.textContent).not.toContain('Agent for Kehikot')
  expect(body.textContent).toContain('Left alone')
  expect(body.querySelector('[data-status="tools"]')!.textContent).toBe('2 connected (1 not running now), 1 left to you')
  /* Who holds the choice, by its own name and program, and a press to its form. */
  const holder = body.querySelector('[data-held-by="kehikot.agent"]')!
  expect(holder.textContent).toContain('Every module’s tools are kept connected.')
  expect(holder.textContent).toContain('Chosen in Agent’s settings, for Agent CLI.')
  expect(holder.querySelector('[data-press="setup-settings"]')!.textContent).toBe('Open Agent’s settings')
  /* Status chips, in words. */
  expect(body.querySelector('[data-module="kehikot.browser"]')!.textContent).toContain('Connected (not running now)')
  expect(body.querySelector('[data-module="kehikko"] [data-tone="ok"]')!.textContent).toBe('Connected')
  expect(body.querySelector('[data-module="kehikot.notes"]')!.textContent).toContain('Left to you')
  expect(body.querySelector('[data-module="kehikot.claude"]')!.textContent).toContain('/mine · Changed by you')
  expect(body.querySelector('[data-status="skills"]')!.textContent).toBe('1 installed, 1 changed by you')
  expect(body.querySelector('[data-hook="off"]')).not.toBeNull()
  expect(body.textContent).toContain('Report them')
  /* Every switch has a name a reader can say; none turns the setup itself on or off. */
  for (const one of switches(body)) expect(named(one).length).toBeGreaterThan(0)
  expect(switches(body).some((one) => named(one).startsWith('Connect every module'))).toBe(false)
  expect(switches(body).some((one) => named(one).startsWith('Install every module'))).toBe(false)
  const panel = (key: string) => body.querySelector(`[role="tabpanel"][id$="-content-${key}"]`)!
  expect(panel('skills').getAttribute('data-state')).toBe('inactive')
  await act(async () => pressTab(tabs[1]!))
  expect(panel('skills').getAttribute('data-state')).toBe('active')
  expect(body.querySelector('[data-held-by="kehikot.agent"]')).not.toBeNull()
  await act(async () => pressTab(tabs[0]!))
  /* A module's switch leaves it out, at once: relayed to the agent module by the host. */
  const browser = body.querySelector<HTMLButtonElement>('[data-module="kehikot.browser"] [role="switch"]')!
  expect(on(browser)).toBe(true)
  expect(named(browser)).toBe('Browser: keep connected')
  await act(async () => browser.click())
  expect(saved).toEqual([{ except: { kind: 'tools', module: 'kehikot.browser', out: true } }])
  expect(body.querySelector('[data-saved]')!.textContent).toBe('Saved')
  expect([...body.querySelectorAll('button')].some((one) => one.textContent === 'Save')).toBe(false)
})

test('with no agent module holding the choice, the sections say what was last chosen is kept', async () => {
  if (!inChild) return
  await render(<Settings.SettingsDialog open onOpenChange={() => {}} load={async () => answer({ setup: null })} section="tools" />)
  const holder = document.querySelector('[data-held-by=""]')!
  expect(holder.textContent).toContain('What was last chosen is kept')
  expect(holder.querySelector('[data-press="setup-settings"]')).toBeNull()
})

test('Skills: Kehikot’s own skills apart from the modules’, kept by the same switch, with their text a press away', async () => {
  if (!inChild) return
  const given = answer()
  given.status.modules[0] = { ...given.status.modules[0]!, skills: [{ name: 'kehikot-module', state: 'installed' }] }
  await render(<Settings.SettingsDialog open onOpenChange={() => {}} load={async () => given} section="skills" />)
  const own = document.querySelector('[data-own-skills]')!
  expect(own.querySelector('h4')!.textContent).toBe('Kehikot’s own skills')
  expect(own.querySelector('[data-module="kehikko"]')!.textContent).toContain('/kehikot-module · Installed')
  expect(named(own.querySelector('[role="switch"]')!)).toBe('Kehikot: keep installed')
  expect(button('Read and install…')).toBeTruthy()
  /* Not listed again among the modules. */
  expect(document.querySelector('[data-exceptions="skills"] [data-module="kehikko"]')).toBeNull()
  expect(document.querySelector('[data-exceptions="skills"] [data-module="kehikot.claude"]')).not.toBeNull()
})

test('Skills: a kehikko-bound skill is said where it works, not as a chip to install', async () => {
  if (!inChild) return
  const where = 'Available in conversations on a kehikko that also has Review and Factory'
  const given = answer()
  given.status.modules.push({ id: 'kehikot.factory', name: 'Factory', tools: null, answering: true, skills: [{ name: 'factory', state: 'installed' }, { name: 'review-factory', state: 'bound', bound: where }] })
  await render(<Settings.SettingsDialog open onOpenChange={() => {}} load={async () => given} section="skills" />)
  const row = document.querySelector('[data-exceptions="skills"] [data-module="kehikot.factory"]')!
  expect([...row.querySelectorAll('[data-tone]')].map((one) => one.textContent)).toEqual(['/factory · Installed'])
  expect(row.querySelector('[data-note]')!.textContent).toBe(`/review-factory · ${where}`)
  expect(row.textContent).not.toContain('Install ')
  expect(document.querySelector('[data-status="skills"]')!.textContent).toBe('2 installed, 1 changed by you, 1 only on a kehikko')
})

test('Project: “Keep this project’s modules running” is the project’s own, on by default, with its memory price, sent with the project', async () => {
  if (!inChild) return
  const saved: unknown[] = []
  const props = {
    answer: answer({ modules: { default: true, projects: {} } }),
    busy: false,
    section: 'project' as const,
    onSection: () => {},
    onChange: (change: unknown) => saved.push(change),
    project: { id: 4, name: 'kollekti', git: true, home: false, missing: false },
    baseBranch: { load: (() => new Promise(() => {})) as never, save: (() => new Promise(() => {})) as never },
  }
  await render(<Settings.SettingsBody {...props} />)
  const keep = switches().find((one) => named(one) === Settings.KEEP_RUNNING.label)!
  expect(keep).toBeTruthy()
  expect(on(keep)).toBe(true)
  const about = document.getElementById(keep.getAttribute('aria-describedby')!)!
  expect(about.textContent).toContain('MB of memory')
  expect(about.textContent).toContain('only the open kehikko’s modules run')
  expect(about.textContent).toContain('Applies only to the project kollekti.')
  expect(panelOf(keep)).toBe(panelFor('project'))
  await act(async () => keep.click())
  expect(saved).toEqual([{ modules: { project: 4, keep: false } }])
})

test('Project: another project’s value does not show here, and nothing is under This computer', async () => {
  if (!inChild) return
  await render(
    <Settings.SettingsBody
      answer={answer({ modules: { default: true, projects: { '9': false } } })}
      busy={false}
      section="modules"
      onSection={() => {}}
      onChange={() => {}}
      project={{ id: 4, name: 'kollekti', git: true, home: false, missing: false }}
      baseBranch={{ load: (() => new Promise(() => {})) as never, save: (() => new Promise(() => {})) as never }}
    />,
  )
  expect(on(switches().find((one) => named(one) === Settings.KEEP_RUNNING.label)!)).toBe(true)
  expect(panelOf(document.querySelector('[data-keep-running-setting]'))).not.toBe(panelFor('modules'))
})

test('Project: no keep-running switch from a host that does not say it', async () => {
  if (!inChild) return
  await render(
    <Settings.SettingsBody answer={answer()} busy={false} section="project" onSection={() => {}} onChange={() => {}} project={{ id: 4, name: 'kollekti', git: true, home: false, missing: false }} baseBranch={{ load: (() => new Promise(() => {})) as never, save: (() => new Promise(() => {})) as never }} />,
  )
  expect(switches().some((one) => named(one) === Settings.KEEP_RUNNING.label)).toBe(false)
})

test('Trackers: the news switch says it is saved on this computer, for this project only', async () => {
  if (!inChild) return
  await render(
    <Settings.SettingsBody
      answer={answer(SCOPED)}
      busy={false}
      section="trackers"
      onSection={() => {}}
      onChange={() => {}}
      project={{ id: 4, name: 'kollekti', git: true, home: false, missing: false }}
      baseBranch={{ load: (() => new Promise(() => {})) as never, save: (() => new Promise(() => {})) as never }}
      trackers={{ tracker: { project: 4, at: null, running: false, sources: [], listing: null } as never, onRefresh() {}, news: { on: true, onChange() {} } }}
    />,
  )
  const text = document.querySelector('[data-tracker-news]')!.textContent!
  expect(text).toContain('Saved on this computer, for this project only.')
  expect(text).not.toContain('kept on this computer')
  expect(document.querySelector('[data-trackers-for]')!.textContent).toContain('saved on this computer, for this project only')
})

test('the module list is searched by name or id', async () => {
  if (!inChild) return
  await render(<Settings.SettingsDialog open onOpenChange={() => {}} load={async () => answer()} section="tools" />)
  const list = document.querySelector('[data-exceptions="tools"]')!
  const search = list.querySelector<HTMLInputElement>('input[type="search"]')!
  expect(search.getAttribute('aria-label')).toBe('Search modules')
  const type = async (text: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      setter.call(search, text)
      search.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  expect(list.querySelectorAll('[data-module]').length).toBe(3)
  await type('brow')
  expect([...list.querySelectorAll('[data-module]')].map((one) => one.getAttribute('data-module'))).toEqual(['kehikot.browser'])
  await type('kehikot.notes')
  expect([...list.querySelectorAll('[data-module]')].map((one) => one.getAttribute('data-module'))).toEqual(['kehikot.notes'])
  await type('nothing like it')
  expect(list.textContent).toContain('No module matches “nothing like it”.')
})

test('Tracker notices: on, which items, and each event, every one a labelled native control', async () => {
  if (!inChild) return
  const saved: unknown[] = []
  await render(
    <Settings.SettingsDialog
      open
      onOpenChange={() => {}}
      load={async () => answer({ notices: DEFAULT_NOTICES })}
      save={(async (change: unknown) => {
        saved.push(change)
        return answer({ notices: DEFAULT_NOTICES })
      }) as typeof Settings.postSettings}
    />,
  )
  const body = document.querySelector('[data-settings]')!
  expect([...body.querySelectorAll('h3')].map((one) => one.textContent)).toContain('Tracker notices')
  expect(body.querySelector('[data-notices-scope="roles"]')).not.toBeNull()
  expect(body.textContent).toContain('Only where I have a role')
  /* This computer's: under App, as Trackers. */
  expect([...body.querySelectorAll('[data-settings-scope="app"] [role="tab"]')].map((one) => one.textContent)).toContain('Trackers')
  const told = Object.values(DEFAULT_NOTICES.events).filter(Boolean).length
  expect(body.querySelector('[data-status="notices"]')!.textContent).toBe(`On · only where you have a role · ${told} of ${Object.keys(DEFAULT_NOTICES.events).length} events`)
  const approved = body.querySelector<HTMLButtonElement>('[data-notice-event="approved"] [role="switch"]')!
  expect(on(approved)).toBe(true)
  expect(named(approved)).toBe('Approved')
  await act(async () => approved.click())
  expect(saved.at(-1)).toEqual({ notices: { events: { approved: false } } })
  const epics = [...body.querySelectorAll<HTMLInputElement>('input[type="radio"]')][1]!
  await act(async () => epics.click())
  expect(saved.at(-1)).toEqual({ notices: { scope: 'epics' } })
  /* An older host says nothing of notices: no section. */
  act(() => unmount?.())
  document.body.innerHTML = ''
  await render(<Settings.SettingsDialog open onOpenChange={() => {}} load={async () => answer()} />)
  expect([...document.querySelectorAll('h3')].map((one) => one.textContent)).not.toContain('Tracker notices')
  expect([...document.querySelectorAll('[role="tab"]')].map((one) => one.textContent)).not.toContain('Tracker notices')
})

test('Agents starting agents: the rule, and the person’s two numbers, each a labelled field kept on Enter or on leaving it', async () => {
  if (!inChild) return
  const saved: unknown[] = []
  /* The server: a number or the rule changed, the rest as it was. */
  let kept = { rule: 'limits' as 'never' | 'limits', most: { running: 4, hour: 12 } }
  const open = (over = {}) =>
    render(
      <Settings.AgentSettingsHost
        load={async () => answer({ starts: kept, ...over })}
        save={(async (change: { starts: { rule?: 'never' | 'limits'; most?: { running?: number; hour?: number } } }) => {
          saved.push(change)
          if (change.starts.most?.running === 9) throw new Error('Kehikot did not save that change. Try again.')
          kept = { ...kept, ...change.starts, most: { ...kept.most, ...change.starts.most } }
          return answer({ starts: kept })
        }) as unknown as typeof Settings.postSettings}
      />,
    ).then(() => act(async () => OpenSettings.openSettings('hook')))
  await open()
  await act(async () => {})
  const field = (which: string) => document.querySelector<HTMLInputElement>(`[data-agent-starts-count="${which}"]`)!
  const rule = () => document.querySelector('[data-agent-starts]')!
  const called = (one: Element) => one.getAttribute('aria-labelledby')!.split(' ').map((id) => document.getElementById(id)!.textContent).join(' … ')
  const type = async (which: string, text: string, end: 'enter' | 'leave') => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(which), text)
      field(which).dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => {
      if (end === 'enter') field(which).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      else field(which).dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    await act(async () => {})
  }
  expect([called(field('running')), called(field('hour'))]).toEqual(['At most … at work at once', 'At most … an hour'])
  expect([field('running').value, field('hour').value]).toEqual(['4', '12'])
  expect(['min', 'max', 'type'].map((one) => field('running').getAttribute(one))).toEqual(['1', '10', 'number'])
  expect(['min', 'max', 'type'].map((one) => field('hour').getAttribute(one))).toEqual(['1', '60', 'number'])
  expect(document.getElementById(field('hour').getAttribute('aria-describedby')!)!.textContent).toBe('In each project. 1 to 60; 12 unless you change it.')
  expect(rule().textContent).toContain('at most 4 at work at once and 12 an hour in a project')
  expect(document.querySelector('[data-settings]')!.textContent).toContain('A smaller number ends none that is at work.')

  /* Typing saves nothing until it is done; one change names one number. */
  await type('running', '7', 'enter')
  expect(saved).toEqual([{ starts: { most: { running: 7 } } }])
  expect(rule().textContent).toContain('at most 7 at work at once and 12 an hour')
  await type('hour', '25', 'leave')
  expect(saved.at(-1)).toEqual({ starts: { most: { hour: 25 } } })
  expect(rule().textContent).toContain('at most 7 at work at once and 25 an hour')
  /* Past the bounds is the bound; no number, or the same one, is no change. */
  await type('running', '400', 'enter')
  expect([saved.at(-1), field('running').value]).toEqual([{ starts: { most: { running: 10 } } }, '10'])
  await type('hour', '0', 'leave')
  expect([saved.at(-1), field('hour').value]).toEqual([{ starts: { most: { hour: 1 } } }, '1'])
  const many = saved.length
  await type('hour', '', 'leave')
  await type('hour', '1', 'enter')
  expect([saved.length, field('hour').value]).toEqual([many, '1'])

  /* Never stays Never when a number changes, and the numbers can be set under it. */
  await act(async () => document.querySelector<HTMLInputElement>('[data-agent-starts] input[value="never"]')!.click())
  await act(async () => {})
  expect(saved.at(-1)).toEqual({ starts: { rule: 'never' } })
  await type('running', '2', 'enter')
  expect(saved.at(-1)).toEqual({ starts: { most: { running: 2 } } })
  expect(rule().getAttribute('data-agent-starts')).toBe('never')
  expect(kept).toEqual({ rule: 'never', most: { running: 2, hour: 1 } })
  /* One that was not saved is said, and the rule goes on saying what is kept. */
  await type('running', '9', 'enter')
  expect(document.querySelector('[data-settings]')!.textContent).toContain('Kehikot did not save that change.')
  expect(rule().textContent).toContain('at most 2 at work at once')

  /* An older host has the rule and no numbers: none are offered, and the rule says what that host holds. */
  act(() => unmount?.())
  document.body.innerHTML = ''
  await open({ starts: { rule: 'limits' } })
  await act(async () => {})
  expect(document.querySelector('[data-agent-starts-most]')).toBeNull()
  expect(rule().textContent).toContain('at most 4 at work at once and 12 an hour')
})

test('a module’s Tools window leaves it out through the agent module’s own setting, as the person', async () => {
  if (!inChild) return
  const posts: { url: string; body: unknown }[] = []
  const held = { module: 'kehikot.agent', name: 'Agent', program: 'Agent CLI' }
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') posts.push({ url: String(url), body: JSON.parse(String(init.body)) })
    if (String(url).startsWith('/host/settings')) return new Response(JSON.stringify(answer({ setup: held })), { status: 200 })
    if (String(url) === '/host/module-settings/set') return new Response(JSON.stringify({ outcome: 'saved', why: '' }), { status: 200 })
    return new Response(JSON.stringify({ ok: false, why: 'Browser is not answering.' }), { status: 409 })
  }) as unknown as typeof fetch
  await render(<Tools.ToolsDialog open onOpenChange={() => {}} module="kehikot.browser" name="Browser" onChanged={() => {}} />)
  const kept = document.querySelector('[data-kept]')!
  expect(kept.getAttribute('data-kept')).toBe('on')
  expect(kept.textContent).toContain('Kept connected by Settings · change')
  const out = kept.querySelector<HTMLInputElement>('input[type="checkbox"]')!
  expect(out.checked).toBe(false)
  await act(async () => out.click())
  for (let i = 0; i < 3; i++) await act(async () => {})
  /* Never relayed by the host: the page's own press, at the one route that mints the person's pass. */
  expect(posts).toEqual([{ url: '/host/module-settings/set', body: { module: 'kehikot.agent', project: null, key: 'agentSetup.toolsExcept', value: ['kehikot.browser', 'kehikot.notes'] } }])
})

test('with the setting off, a module’s window points to Settings', async () => {
  if (!inChild) return
  globalThis.fetch = (async (url: string) => {
    if (String(url).startsWith('/host/settings')) {
      return new Response(JSON.stringify(answer({ settings: { ...DEFAULT_SETTINGS, asked: true, tools: { auto: false, except: [] } } })), { status: 200 })
    }
    return new Response(JSON.stringify({ ok: false, why: 'no' }), { status: 409 })
  }) as unknown as typeof fetch
  await render(<Tools.ToolsDialog open onOpenChange={() => {}} module="kehikot.browser" name="Browser" onChanged={() => {}} />)
  expect(document.querySelector('[data-kept="off"]')!.textContent).toBe('Do this for every module → Settings')
})

test('the gear, ⌘, and openSettings(section) open Settings; the bare shell event does too', async () => {
  if (!inChild) return
  await render(
    <>
      <Bar.SettingsGear />
      <Settings.AgentSettingsHost load={async () => answer()} />
    </>,
  )
  const gear = document.querySelector<HTMLButtonElement>('[data-testid="settings-gear"]')!
  expect(gear.getAttribute('aria-label')).toBe('Settings')
  expect(['Meta+,', 'Control+,']).toContain(gear.getAttribute('aria-keyshortcuts')!)
  expect(document.querySelector('[data-settings]')).toBeNull()
  await act(async () => gear.click())
  await act(async () => {})
  expect(document.querySelector('[data-settings]')).not.toBeNull()
  const closeIt = () => [...document.querySelectorAll('button')].find((one) => one.textContent === 'Close')!.click()
  await act(async () => closeIt())
  expect(document.querySelector('[data-settings]')).toBeNull()

  /* The chord, by the platform this page is on. */
  const mac = OpenSettings.onMac()
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: ',', metaKey: mac, ctrlKey: !mac, bubbles: true }))
  })
  await act(async () => {})
  expect(document.querySelector('[data-settings]')).not.toBeNull()
  await act(async () => closeIt())

  /* Named section: a module's Tools window lands on Module tools. */
  await act(async () => OpenSettings.openSettings('tools'))
  await act(async () => {})
  const selected = document.querySelector('[role="tab"][aria-selected="true"]')!
  expect(selected.textContent).toBe('Module tools1 left alone')
  await act(async () => closeIt())

  /* What the desktop shell would send: the bare event, no section. */
  await act(async () => window.dispatchEvent(new Event(AgentSettings.OPEN_EVENT)))
  await act(async () => {})
  expect(document.querySelector('[data-settings]')).not.toBeNull()
})

test('the chord is ⌘, on a Mac and Ctrl+, elsewhere, never with Shift or Alt', () => {
  if (!inChild) return
  const key = (over: Partial<KeyboardEvent>) => ({ key: ',', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...over })
  expect(OpenSettings.isSettingsChord(key({ metaKey: true }), true)).toBe(true)
  expect(OpenSettings.isSettingsChord(key({ ctrlKey: true }), true)).toBe(false)
  expect(OpenSettings.isSettingsChord(key({ ctrlKey: true }), false)).toBe(true)
  expect(OpenSettings.isSettingsChord(key({ metaKey: true }), false)).toBe(false)
  expect(OpenSettings.isSettingsChord(key({ metaKey: true, shiftKey: true }), true)).toBe(false)
  expect(OpenSettings.isSettingsChord(key({ metaKey: true, altKey: true }), true)).toBe(false)
  expect(OpenSettings.isSettingsChord(key({ key: 'n', altKey: true, shiftKey: true }), true)).toBe(false)
  expect(AgentSettings.chordSaid(true)).toBe('⌘,')
  expect(AgentSettings.chordSaid(false)).toBe('Ctrl+,')
  expect(AgentSettings.nextChordSaid(true)).toBe('⌥⇧N')
  expect(AgentSettings.nextChordSaid(false)).toBe('Alt+Shift+N')
})

test('About: the version, the protocol, and the release notes and storage overview', async () => {
  if (!inChild) return
  globalThis.fetch = (async (url: string) => {
    if (String(url).startsWith('/host/health')) return new Response(JSON.stringify({ ok: true, version: '0.1.99' }), { status: 200 })
    return new Response(JSON.stringify({ ok: false }), { status: 404 })
  }) as unknown as typeof fetch
  let storage = 0
  window.addEventListener('kehikot:storage', () => storage++)
  let closed = 0
  await render(<Settings.SettingsDialog open onOpenChange={(open) => (closed += open ? 0 : 1)} load={async () => answer()} section="about" />)
  await act(async () => {})
  const about = document.querySelector('[data-about]')!
  const protocol = about.querySelector('[data-protocol]')!
  expect(protocol.previousElementSibling!.textContent).toBe('Module protocol')
  expect(protocol.querySelector('.font-mono')!.textContent).toMatch(/^\d+\.\d+\.\d+$/)
  expect(protocol.querySelector('[data-protocol-meaning]')!.textContent).toBe(Settings.PROTOCOL_MEANING)
  /* Beneath the app version, not before it. */
  expect(about.querySelector('[data-version]')!.compareDocumentPosition(protocol) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(about.querySelector('[data-version="host"]')!.textContent).toContain('host 0.1.99')
  expect(button('All release notesKehikot’s releases on GitHub, newest first.')).toBeTruthy()
  expect(button('Build your own moduleThe guide to making a Kehikot module, from the first question to its first release. In your agent, /kehikot-module walks you through it.')).toBeTruthy()
  await act(async () => button('Storage overviewWhat every module’s data takes in every project, and Kehikot’s own.').click())
  await act(async () => new Promise((done) => setTimeout(done, 5)))
  expect(closed).toBe(1)
  expect(storage).toBe(1)
})

test('Project: the open project’s base branch, origin’s default until set, checked before it is taken', async () => {
  if (!inChild) return
  const saved: (string | null)[] = []
  const door = {
    load: async () => ({ set: null, origin: 'main', branch: 'main' }),
    save: async (_project: number, branch: string | null) => {
      saved.push(branch)
      if (branch === 'nope') return { ok: false as const, why: 'origin has no branch called nope. Push it first, or name a branch origin has. The base branch was not changed.' }
      const base = { set: branch, origin: 'main', branch: branch ?? 'main' }
      return { ok: true as const, said: branch ? `The base branch is ${branch}.` : "The base branch is origin's default, main.", base }
    },
  }
  await render(
    <Settings.SettingsDialog
      open
      onOpenChange={() => {}}
      load={async () => answer()}
      section="project"
      project={{ id: 4, name: 'kollekti', git: true }}
      baseBranch={door}
    />,
  )
  const body = document.querySelector('[data-settings]')!
  expect([...body.querySelectorAll('[data-settings-scope="app"] [role="tab"]')].map((one) => one.textContent)).toEqual(['Module tools1 left alone', 'Skills', 'Conversations', 'Modules', 'Development', 'Appearance', 'About'])
  expect(body.querySelector('[data-settings-scope="project"] h3')!.textContent).toBe('Project “kollekti”')
  expect([...body.querySelectorAll('[data-settings-scope="project"] [role="tab"]')].map((one) => one.textContent)).toEqual(['Base branch'])
  const form = body.querySelector('[data-base-branch]')!
  expect(form.getAttribute('data-base-branch')).toBe('default')
  expect(form.textContent).toContain('The branch agents start their work from and updates are pulled from.')
  expect(form.querySelector('[data-base-branch-now]')!.textContent).toBe('Nothing is set, so origin’s default is used: main.')
  const field = form.querySelector<HTMLInputElement>('input')!
  expect(document.querySelector(`label[for="${field.id}"]`)!.textContent).toBe('Base branch')
  expect(field.placeholder).toBe('main')
  expect(button('Save').disabled).toBe(true)
  expect(button('Use origin’s default')).toBeUndefined()

  const type = async (text: string) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    await act(async () => {
      setter.call(field, text)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
  }
  await type('nope')
  await act(async () => button('Save').click())
  expect(saved).toEqual(['nope'])
  expect(form.querySelector('[role="alert"]')!.textContent).toContain('origin has no branch called nope')
  expect(form.getAttribute('data-base-branch')).toBe('default')

  await type('development')
  await act(async () => button('Save').click())
  expect(saved).toEqual(['nope', 'development'])
  expect(form.querySelector('[role="alert"]')).toBeNull()
  expect(form.getAttribute('data-base-branch')).toBe('set')
  expect(form.querySelector('[data-base-branch-now]')!.textContent).toBe('development is set for this project. Origin’s default is main.')
  expect(form.querySelector('[data-base-branch-said]')!.textContent).toBe('The base branch is development.')

  await act(async () => button('Use origin’s default').click())
  expect(saved).toEqual(['nope', 'development', null])
  expect(form.getAttribute('data-base-branch')).toBe('default')
  expect(field.value).toBe('')
})

test('Project: no section without an open project, and a sentence for one that cannot have a base branch', async () => {
  if (!inChild) return
  let loads = 0
  const door = {
    load: async () => {
      loads += 1
      return { set: null, origin: 'main', branch: 'main' }
    },
    save: async () => ({ ok: false as const, why: 'unused' }),
  }
  await render(<Settings.SettingsDialog open onOpenChange={() => {}} load={async () => answer()} baseBranch={door} />)
  expect([...document.querySelectorAll('[role="tab"]')].map((one) => one.textContent)).not.toContain('Project')
  act(() => unmount?.())
  document.body.innerHTML = ''
  await render(
    <Settings.SettingsDialog open onOpenChange={() => {}} load={async () => answer()} section="project" project={{ id: 2, name: 'thesis', git: false }} baseBranch={door} />,
  )
  expect(document.querySelector('[data-base-branch="unavailable"]')!.textContent).toBe('thesis is not a git repository, so it has no base branch.')
  expect(loads).toBe(0)
})

const LIMIT_NOTICE = "Kehikot's share of your GitHub GraphQL limit is used until 09:52 AM."

test('the limit notice carries "Change limit"; other sentences do not', async () => {
  if (!inChild) return
  await render(
    <>
      <TrackerReading.WithLimitLink text={LIMIT_NOTICE} />
      <TrackerReading.WithLimitLink text="Your GitHub limit is down to 400 of 5,000" />
    </>,
  )
  const buttons = [...document.querySelectorAll('button')]
  expect(buttons.map((one) => one.textContent)).toEqual(['Change limit'])
  expect(buttons[0]!.closest('div')!.textContent).toContain(LIMIT_NOTICE)
})

test('pressing "Change limit" opens Settings at the share control, focused and lit, and the control saves', async () => {
  if (!inChild) return
  const saved: unknown[] = []
  const load = async () => answer({ github: { share: 20 } })
  const save = async (change: unknown) => {
    saved.push(change)
    return answer({ github: { share: 30 } })
  }
  await render(
    <>
      <TrackerReading.WithLimitLink text={LIMIT_NOTICE} />
      <Settings.AgentSettingsHost load={load} save={save as typeof Settings.postSettings} />
    </>,
  )
  expect(document.querySelector('[data-settings]')).toBeNull()
  await act(async () => button('Change limit').click())
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60))
  })
  const row = document.querySelector('[data-settings-target="github-share"]')!
  expect(row).toBeTruthy()
  expect(row.getAttribute('data-lit')).toBe('true')
  const field = row.querySelector('input')!
  expect(document.activeElement).toBe(field)
  expect(field.value).toBe('20')
  await act(async () => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    set.call(field, '30')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => {
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  expect(saved).toEqual([{ github: { share: 30 } }])
})

/* ---- Settings by scope ---- */

const SCOPED = { notices: DEFAULT_NOTICES, github: { share: 50 }, updates: { auto: true }, modules: { default: true, projects: { '4': false } } }
const MODULE_REFS = [
  { id: 'kehikot.agent', name: 'Agent', settings: true },
  { id: 'kehikot.notes', name: 'Notes' },
]
const KEHIKKO = { id: 3, name: 'Writing', project: 4 }
const PROJECT = { id: 4, name: 'kollekti', git: true, home: false, missing: false }
const never = (() => new Promise(() => {})) as never
const panelOf = (el: Element | null) => el?.closest('[role="tabpanel"]')?.id ?? null
const panelFor = (page: string) => document.querySelector(`[data-section="${page}"]`)!.getAttribute('aria-controls')

test('each setting appears under the scope it is stored at, and each scope says what it affects', async () => {
  if (!inChild) return
  await render(
    <Settings.SettingsBody
      answer={answer(SCOPED)}
      busy={false}
      section="tools"
      onSection={() => {}}
      onChange={() => {}}
      project={PROJECT}
      baseBranch={{ load: never, save: never }}
      modules={MODULE_REFS}
      kehikko={KEHIKKO}
      trackers={{ tracker: { project: 4, at: null, running: false, sources: [], listing: null } as never, onRefresh() {}, news: { on: true, onChange() {} } }}
    />,
  )
  const scopes = [...document.querySelectorAll('[data-settings-scope]')]
  expect(scopes.map((one) => one.getAttribute('data-settings-scope'))).toEqual(['app', 'project', 'kehikko', 'module'])
  expect(scopes.map((one) => one.querySelector('h3')!.textContent)).toEqual(['This computer', 'Project “kollekti”', 'Kehikko “Writing”', 'Modules'])
  /* Every tab list is named by its scope's heading. */
  for (const scope of scopes) expect(scope.querySelector('[role="tablist"]')!.getAttribute('aria-labelledby')).toBe(scope.querySelector('h3')!.id)
  const tabsOf = (scope: string) => [...document.querySelectorAll(`[data-settings-scope="${scope}"] [role="tab"]`)].map((one) => one.getAttribute('data-section'))
  expect(tabsOf('app')).toEqual(['tools', 'skills', 'hook', 'notices', 'modules', 'development', 'appearance', 'about'])
  expect(tabsOf('project')).toEqual(['project', 'trackers'])
  expect(tabsOf('kehikko')).toEqual(['kehikko-general', 'kehikko-skills', 'kehikko-agents'])
  expect(tabsOf('module')).toEqual(['module:kehikot.agent'])

  /* Machine-wide (frame.sqlite): under This computer. */
  expect(panelOf(document.querySelector('[data-auto-updates-setting]'))).toBe(panelFor('modules'))
  expect(panelOf(document.querySelector('[data-settings-target="github-share"]'))).toBe(panelFor('notices'))
  expect(panelOf(document.querySelector('[data-notices-scope]'))).toBe(panelFor('notices'))
  /* The project's own (its .kehikot/, or keyed by its id): under the project. */
  expect(panelOf(document.querySelector('[data-trackers-project]'))).toBe(panelFor('trackers'))
  expect(panelOf(document.querySelector('[data-tracker-news]'))).toBe(panelFor('trackers'))
  expect(panelOf(document.querySelector('[data-base-branch]'))).toBe(panelFor('project'))
  expect(panelOf(document.querySelector('[data-keep-running-setting]'))).toBe(panelFor('project'))
  expect(document.querySelector('[data-keep-running-setting]')!.textContent).toContain('Applies only to the project kollekti.')
  /* No module's form anywhere among them. */
  expect(document.querySelector('[data-module-settings]')).toBeNull()
  expect(document.querySelector('[data-scope-lead]')!.textContent).toBe('This computer · These apply to every project on this computer.')
})

test('the scope sentence follows the page: project, kehikko, module', async () => {
  if (!inChild) return
  const lead = async (section: string) => {
    await render(
      <Settings.SettingsBody answer={answer(SCOPED)} busy={false} section={section as never} onSection={() => {}} onChange={() => {}} project={PROJECT} baseBranch={{ load: never, save: never }} modules={MODULE_REFS} kehikko={KEHIKKO} modulesApi={{ list: never, read: never, set: never, file: never }} />,
    )
    const said = document.querySelector('[data-scope-lead]')!.textContent
    act(() => unmount?.())
    document.body.innerHTML = ''
    return said
  }
  expect(await lead('project')).toBe('Project “kollekti” · These apply only to the project kollekti.')
  expect(await lead('kehikko-general')).toBe('Kehikko “Writing” · These apply only to the kehikko Writing.')
  expect(await lead('module:kehikot.agent')).toContain('These are Agent’s own settings.')
})

test('entry points land on the right scope, the page’s tab focused; Escape closes', async () => {
  if (!inChild) return
  const held = { module: 'kehikot.agent', name: 'Agent', program: 'Agent CLI' }
  await render(
    <Settings.AgentSettingsHost
      load={async () => answer({ ...SCOPED, setup: held })}
      project={PROJECT}
      modules={MODULE_REFS}
      kehikko={KEHIKKO}
      kehikot={[KEHIKKO, { id: 5, name: 'Review', project: 4 }]}
      trackers={{ tracker: { project: 4, at: null, running: false, sources: [], listing: null } as never, onRefresh() {}, news: null }}
    />,
  )
  const active = () => document.querySelector('[role="tab"][data-state="active"]')
  const lead = () => document.querySelector('[data-scope-lead]')?.getAttribute('data-scope-lead')
  const escape = async () => {
    await act(async () => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
    await act(async () => {})
    expect(document.querySelector('[data-settings]')).toBeNull()
  }

  /* A module's row in Kehikko modules: its own page. */
  await act(async () => OpenSettings.openModuleSettings('kehikot.agent'))
  await act(async () => {})
  expect(active()!.getAttribute('data-section')).toBe('module:kehikot.agent')
  expect(lead()).toBe('module')
  expect(document.activeElement).toBe(active())
  await escape()

  /* The tracker notice's "Change sources": the project's Trackers. */
  await act(async () => OpenSettings.openSettings(AgentSettings.SETTINGS_TARGETS.trackerSources.section, AgentSettings.SETTINGS_TARGETS.trackerSources.target))
  await act(async () => {})
  expect(active()!.getAttribute('data-section')).toBe('trackers')
  expect(lead()).toBe('project')
  await escape()

  /* The kehikko menu's gear on another kehikko's row: that kehikko's pages. */
  await act(async () => (await import('../src/host/kehikkoSettingsClient.ts')).openKehikkoSettings('general', undefined, 5))
  await act(async () => {})
  expect(active()!.getAttribute('data-section')).toBe('kehikko-general')
  expect(document.querySelector('[data-settings-scope="kehikko"] h3')!.textContent).toBe('Kehikko “Review”')
  await escape()

  /* The share link: This computer › Trackers. */
  await act(async () => OpenSettings.openSettings(AgentSettings.SETTINGS_TARGETS.githubShare.section, AgentSettings.SETTINGS_TARGETS.githubShare.target))
  await act(async () => {})
  expect(active()!.getAttribute('data-section')).toBe('notices')
  expect(lead()).toBe('app')

  /* "Open Agent's settings" where the agent setup is shown: the module's page. */
  await act(async () => pressTab(document.querySelector('[data-section="tools"]')!))
  await act(async () => button('Open Agent’s settings').click())
  await act(async () => {})
  expect(active()!.getAttribute('data-section')).toBe('module:kehikot.agent')
  await escape()
})

test('moving focus to another scope’s tab does not change the page; Enter opens it', async () => {
  if (!inChild) return
  const opened: string[] = []
  await render(<Settings.SettingsBody answer={answer(SCOPED)} busy={false} section="appearance" onSection={(page) => void opened.push(page)} onChange={() => {}} project={PROJECT} baseBranch={{ load: never, save: never }} modules={MODULE_REFS} />)
  const other = document.querySelector<HTMLElement>('[data-section="project"]')!
  await act(async () => other.focus())
  expect(opened).toEqual([])
  expect(document.querySelector('[role="tab"][data-state="active"]')!.getAttribute('data-section')).toBe('appearance')
  await act(async () => other.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
  expect(opened).toEqual(['project'])
})
