import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { headerItemsSchema, settingsDeclarationSchema, type HeaderItem, type SettingField } from 'kehikot-module-protocol'

import type { SetAnswer, SettingsAnswer, SettingsListed } from '../src/shared/moduleSettings.ts'

/*
 * A module's settings, rendered (protocol 2.15.0): the form drawn from what the module declared —
 * a switch, a text field, a number, a select and a list — each change sent and said ("Saved", or
 * the module's sentence), "Open the file", the modal, Settings › Modules, and the gear in a
 * container's header at 380, 280 and 200 pixels, folded and unfolded.
 *
 * In a process of its own, for the reason `header-menus.test.tsx` gives: Radix decides at load
 * whether it has a DOM.
 */

const inChild = process.env.MODULE_SETTINGS_DOM === '1'
const TESTS = 17

if (!inChild) {
  test('the module settings, rendered in a process of their own', () => {
    const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], {
      env: { ...process.env, MODULE_SETTINGS_DOM: '1' },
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
let UI: typeof import('../src/canvas/ModuleSettings.tsx')
let Settings: typeof import('../src/canvas/Settings.tsx')
let Box: typeof import('../src/canvas/Container.tsx')
let TooltipProvider: typeof import('../src/components/ui/tooltip.tsx').TooltipProvider

beforeAll(async () => {
  if (!inChild) return
  GlobalRegistrator.register()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  React = await import('react')
  act = React.act
  ;({ createRoot } = await import('react-dom/client'))
  WIDTH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')
  UI = await import('../src/canvas/ModuleSettings.tsx')
  Settings = await import('../src/canvas/Settings.tsx')
  Box = await import('../src/canvas/Container.tsx')
  ;({ TooltipProvider } = await import('../src/components/ui/tooltip.tsx'))
})

afterAll(async () => {
  if (!inChild) return
  await GlobalRegistrator.unregister()
})

let unmount: (() => void) | null = null
let WIDTH: PropertyDescriptor | undefined
afterEach(() => {
  if (!inChild) return
  if (WIDTH) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', WIDTH)
  act(() => unmount?.())
  unmount = null
  document.body.innerHTML = ''
  UI.setSettingsFileOpener(null)
})

const FIELDS: SettingField[] = settingsDeclarationSchema.parse([
  { key: 'judgeMerges', label: 'Let the judge merge', description: 'Merges an approved job.', type: 'boolean', default: false, personOnly: true },
  { key: 'defaultRule', label: 'Ready for another review', type: 'string', default: 'when they ask' },
  { key: 'rounds', label: 'Rounds', type: 'number', default: 3 },
  { key: 'door', label: 'Door', type: 'choice', choices: [{ value: 'one-way', label: 'One-way' }, { value: 'two-way', label: 'Two-way' }], default: 'one-way' },
  { key: 'doorRules', label: 'Door rules', type: 'list', default: ['label docs → two-way'] },
])

/** A module behind the form, kept in memory: it saves what it is sent, except what it refuses. */
function fakeApi(over: { refuse?: string; file?: { path: string; file: string; text: string } } = {}) {
  const values: Record<string, unknown> = { judgeMerges: false, defaultRule: 'when they ask', rounds: 3, door: 'one-way', doorRules: ['label docs → two-way'] }
  const sent: { module: string; project: number | null; key: string; value: unknown }[] = []
  const api: import('../src/canvas/ModuleSettings.tsx').SettingsApi = {
    list: async (): Promise<SettingsListed[]> => [
      { id: 'kehikot.factory', name: 'Factory', icon: 'lucide:factory', ready: true, fields: FIELDS },
      { id: 'kehikot.notes', name: 'Notes', icon: null, ready: true, fields: [] },
      { id: 'kehikot.flows', name: 'Flows', icon: null, ready: false, fields: [] },
    ],
    read: async (module): Promise<SettingsAnswer> => ({ ok: true, module, name: 'Factory', fields: FIELDS, values: { ...values }, file: '.kehikot/factory/settings.json', problem: null }),
    set: async (module, project, key, value): Promise<SetAnswer> => {
      sent.push({ module, project, key, value })
      if (over.refuse && key === over.refuse) return { outcome: 'refused', why: 'Factory will not take that.' }
      values[key] = value
      return { outcome: 'saved', why: '', values: { ...values } }
    },
    file: async () => (over.file ? { ok: true, ...over.file } : { ok: false, why: 'Factory does not say where it keeps its settings.' }),
  }
  return { api, sent, values }
}

async function render(element: import('react').ReactElement) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(<TooltipProvider>{element}</TooltipProvider>)
  })
  await act(async () => {})
  unmount = () => root.unmount()
  return host
}

const field = (key: string) => document.querySelector<HTMLElement>(`[data-setting="${key}"]`)
const note = (key: string) => field(key)?.querySelector('[data-setting-note]')?.textContent ?? ''

function type(input: HTMLInputElement, text: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  set.call(input, text)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('the form', () => {
  if (!inChild) return

  test('draws each type as its control, with its label, description and who may change it', async () => {
    const { api } = fakeApi()
    await render(<UI.ModuleSettingsForm module="kehikot.factory" project={7} api={api} />)
    expect([...document.querySelectorAll('[data-setting]')].map((el) => [el.getAttribute('data-setting'), el.getAttribute('data-control')])).toEqual([
      ['judgeMerges', 'switch'],
      ['defaultRule', 'text'],
      ['rounds', 'number'],
      ['door', 'select'],
      ['doorRules', 'lines'],
    ])
    expect(field('judgeMerges')!.querySelector('[role="switch"]')!.getAttribute('aria-checked')).toBe('false')
    expect(field('judgeMerges')!.textContent).toContain('Merges an approved job.')
    expect(field('judgeMerges')!.querySelector('[data-person-only]')).not.toBeNull()
    expect(field('defaultRule')!.querySelector('[data-person-only]')).toBeNull()
    expect(field('defaultRule')!.querySelector<HTMLInputElement>('input')!.value).toBe('when they ask')
    expect(field('rounds')!.querySelector<HTMLInputElement>('input')!.type).toBe('number')
    expect(field('door')!.querySelector<HTMLSelectElement>('select')!.value).toBe('one-way')
    expect(field('doorRules')!.querySelectorAll('input').length).toBe(2)
  })

  test('a switch, a select, a text and a number each save once, through the module, and say "Saved"', async () => {
    const { api, sent } = fakeApi()
    await render(<UI.ModuleSettingsForm module="kehikot.factory" project={7} api={api} />)
    await act(async () => field('judgeMerges')!.querySelector<HTMLElement>('[role="switch"]')!.click())
    await act(async () => {})
    expect(sent).toEqual([{ module: 'kehikot.factory', project: 7, key: 'judgeMerges', value: true }])
    expect(note('judgeMerges')).toBe('Saved')
    expect(field('judgeMerges')!.querySelector('[role="switch"]')!.getAttribute('aria-checked')).toBe('true')

    const select = field('door')!.querySelector<HTMLSelectElement>('select')!
    await act(async () => {
      select.value = 'two-way'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await act(async () => {})
    expect(sent.at(-1)).toEqual({ module: 'kehikot.factory', project: 7, key: 'door', value: 'two-way' })

    const text = field('defaultRule')!.querySelector<HTMLInputElement>('input')!
    await act(async () => type(text, 'after two hours'))
    await act(async () => text.dispatchEvent(new FocusEvent('focusout', { bubbles: true })))
    await act(async () => {})
    expect(sent.at(-1)).toEqual({ module: 'kehikot.factory', project: 7, key: 'defaultRule', value: 'after two hours' })

    const number = field('rounds')!.querySelector<HTMLInputElement>('input')!
    await act(async () => type(number, '5'))
    await act(async () => number.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    await act(async () => {})
    expect(sent.at(-1)).toEqual({ module: 'kehikot.factory', project: 7, key: 'rounds', value: 5 })
    expect(sent.length).toBe(4)
  })

  test('the list editor adds a line and removes one, each as one change of the whole list', async () => {
    const { api, sent } = fakeApi()
    await render(<UI.ModuleSettingsForm module="kehikot.factory" project={7} api={api} />)
    const adding = field('doorRules')!.querySelector<HTMLInputElement>('input[placeholder="Add a line"]')!
    await act(async () => type(adding, 'path docs/** → two-way'))
    await act(async () => field('doorRules')!.querySelector<HTMLElement>('[aria-label="add the line"]')!.click())
    await act(async () => {})
    expect(sent.at(-1)!.value).toEqual(['label docs → two-way', 'path docs/** → two-way'])
    await act(async () => field('doorRules')!.querySelector<HTMLElement>('[aria-label="remove line 1"]')!.click())
    await act(async () => {})
    expect(sent.at(-1)!.value).toEqual(['path docs/** → two-way'])
  })

  test("a refusal says the module's sentence, and the value stays as the module keeps it", async () => {
    const { api } = fakeApi({ refuse: 'judgeMerges' })
    await render(<UI.ModuleSettingsForm module="kehikot.factory" project={7} api={api} />)
    await act(async () => field('judgeMerges')!.querySelector<HTMLElement>('[role="switch"]')!.click())
    await act(async () => {})
    expect(note('judgeMerges')).toBe('Factory will not take that.')
    expect(field('judgeMerges')!.querySelector('[data-setting-note]')!.getAttribute('data-setting-note')).toBe('refused')
    expect(field('judgeMerges')!.querySelector('[role="switch"]')!.getAttribute('aria-checked')).toBe('false')
  })

  test('a module that cannot be read says why, and draws no field', async () => {
    const { api } = fakeApi()
    await render(<UI.ModuleSettingsForm module="kehikot.factory" project={7} api={{ ...api, read: async () => ({ ok: false, why: 'kehikot.factory is not running.' }) }} />)
    expect(document.querySelector('[data-settings-why]')!.textContent).toBe('kehikot.factory is not running.')
    expect(document.querySelector('[data-setting]')).toBeNull()
  })
})

describe('open the file', () => {
  if (!inChild) return

  test('with no Editor on the kehikko, the file is shown read-only in a dialog', async () => {
    const { api } = fakeApi({ file: { path: '/p/.kehikot/factory/settings.json', file: '.kehikot/factory/settings.json', text: '{\n  "judgeMerges": false\n}\n' } })
    await render(<UI.ModuleSettingsForm module="kehikot.factory" project={7} api={api} />)
    await act(async () => document.querySelector<HTMLElement>('[data-settings-open-file]')!.click())
    await act(async () => {})
    const shown = document.querySelector('[data-settings-file]')!
    expect(shown.textContent).toContain('"judgeMerges": false')
    expect(shown.textContent).toContain('Read-only.')
    expect(shown.querySelector('textarea, input')).toBeNull()
  })

  test('with an Editor, the page is asked to point it at the file, and the modal may close', async () => {
    const { api } = fakeApi({ file: { path: '/p/.kehikot/factory/settings.json', file: '.kehikot/factory/settings.json', text: '{}' } })
    const opened: string[] = []
    UI.setSettingsFileOpener((path) => {
      opened.push(path)
      return true
    })
    let closed = 0
    await render(<UI.ModuleSettingsForm module="kehikot.factory" project={7} api={api} onOpened={() => (closed += 1)} />)
    await act(async () => document.querySelector<HTMLElement>('[data-settings-open-file]')!.click())
    await act(async () => {})
    expect(opened).toEqual(['/p/.kehikot/factory/settings.json'])
    expect(closed).toBe(1)
    expect(document.querySelector('[data-settings-file]')).toBeNull()
  })
})

describe('the modal and a module’s page in Settings', () => {
  if (!inChild) return

  test('the modal is titled "<Module> settings" and holds the form', async () => {
    const { api } = fakeApi()
    await render(<UI.ModuleSettingsDialog open onOpenChange={() => {}} module="kehikot.factory" name="Factory" project={{ id: 7, name: 'thesis' }} api={api} />)
    await act(async () => {})
    const dialog = document.querySelector('[data-module-settings-dialog="kehikot.factory"]')!
    expect(dialog.textContent).toContain('Factory settings')
    expect(dialog.textContent).toContain('For thesis.')
    expect(dialog.querySelectorAll('[data-setting]').length).toBe(5)
  })

  const MODULES = [
    { id: 'kehikot.factory', name: 'Factory', icon: 'lucide:factory', settings: true },
    { id: 'kehikot.notes', name: 'Notes' },
  ]
  const body = (section: string, api: import('../src/canvas/ModuleSettings.tsx').SettingsApi) => (
    <Settings.SettingsBody answer={null} busy={false} section={section as never} onSection={() => {}} onChange={() => {}} modules={MODULES} modulesApi={api} project={{ id: 7, name: 'thesis', git: true, home: false, missing: false }} />
  )

  test('a module’s settings are its own page under Modules, said to be its own, and nowhere in the app’s pages', async () => {
    const { api } = fakeApi()
    await render(body('modules', api))
    /* Every app page is drawn (forceMount); none of them holds a module's form. */
    expect(document.querySelector('[data-setting]')).toBeNull()
    expect(document.querySelector('[data-module-settings]')).toBeNull()
    const modules = document.querySelector('[data-settings-scope="module"]')!
    expect(modules.querySelector('h3')!.textContent).toBe('Modules')
    /* Only a module that declared settings has a page. */
    expect([...modules.querySelectorAll('[role="tab"]')].map((one) => one.textContent?.trim())).toEqual(['Factory'])
    expect(document.querySelector('[data-modules-own]')!.textContent).toContain('1 module has settings')
    act(() => unmount?.())
    await render(body('module:kehikot.factory', api))
    await act(async () => {})
    expect(document.querySelector('[data-scope-lead]')!.getAttribute('data-scope-lead')).toBe('module')
    expect(document.querySelector('[data-scope-lead]')!.textContent).toContain('These are Factory’s own settings.')
    const page = document.querySelector('[data-settings-module="kehikot.factory"]')!
    expect(page.querySelector('[data-module-icon]')).not.toBeNull()
    expect(page.querySelectorAll('[data-setting]').length).toBe(5)
  })

  test('the container’s window and the Settings page show the same fields and save the same way', async () => {
    const one = fakeApi()
    await render(<UI.ModuleSettingsDialog open onOpenChange={() => {}} module="kehikot.factory" name="Factory" project={{ id: 7, name: 'thesis' }} api={one.api} />)
    await act(async () => {})
    const fromContainer = [...document.querySelectorAll('[data-setting]')].map((el) => [el.getAttribute('data-setting'), el.getAttribute('data-control')])
    await act(async () => field('judgeMerges')!.querySelector<HTMLElement>('[role="switch"]')!.click())
    await act(async () => {})
    expect(note('judgeMerges')).toBe('Saved')
    act(() => unmount?.())
    document.body.innerHTML = ''

    const two = fakeApi()
    await render(body('module:kehikot.factory', two.api))
    await act(async () => {})
    const fromSettings = [...document.querySelectorAll('[data-setting]')].map((el) => [el.getAttribute('data-setting'), el.getAttribute('data-control')])
    expect(fromSettings).toEqual(fromContainer)
    await act(async () => field('judgeMerges')!.querySelector<HTMLElement>('[role="switch"]')!.click())
    await act(async () => {})
    expect(note('judgeMerges')).toBe('Saved')
    expect(two.sent).toEqual(one.sent)
    expect(two.sent).toEqual([{ module: 'kehikot.factory', project: 7, key: 'judgeMerges', value: true }])
    /* No Save button anywhere: each change applies as it is made. */
    expect([...document.querySelectorAll('[data-settings-module] button')].some((b) => b.textContent?.trim() === 'Save')).toBe(false)
  })
})

describe('the gear in the header', () => {
  if (!inChild) return

  const presence = (settings: boolean) =>
    ({
      id: 'kehikot.factory',
      at: 'http://127.0.0.1:7920',
      condition: 'ready',
      reached: true,
      name: 'Factory',
      line: '',
      agent: { kind: 'none' },
      module: { name: 'Factory', declares: { protocol: '>=2', uses: [], storage: false, ...(settings ? { settings: FIELDS } : {}) } },
    }) as unknown as import('../src/host/registry.ts').Presence

  const menus = (): HeaderItem[] => headerItemsSchema.parse([{ kind: 'switch', id: 'view', label: 'View', options: [{ id: 'board', label: 'Board' }, { id: 'runs', label: 'Runs' }], value: 'board' }])

  /** The header as wide as said: every `.container-grip` measures `width`. */
  async function header(width: number, collapsed: boolean, settings: boolean, onSettings: () => void) {
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList?.contains('container-grip') ? width : 0
      },
    })
    const nothing = () => {}
    await render(
      <Box.Container
        presence={presence(settings)}
        showing={{ kind: 'page' }}
        fault={null}
        body={nothing}
        grow={false}
        onGrow={nothing}
        pinned={false}
        onPin={nothing}
        collapsed={collapsed}
        onCollapse={nothing}
        header={menus()}
        filters={[]}
        chosen={{}}
        onChoose={nothing}
        onEverything={nothing}
        clear={null}
        onClear={nothing}
        refresh={undefined}
        refreshEvery={null}
        onRefresh={nothing}
        onRefreshEvery={nothing}
        selected={false}
        onSelect={nothing}
        onPrompts={nothing}
        onTools={nothing}
        onSettings={onSettings}
        onStarted={nothing}
        onRemove={nothing}
        kehikko="thesis"
        epic={null}
      />,
    )
  }

  async function openMenu(which: string) {
    await act(async () => {
      document.querySelector(`[data-menu="${which}"]`)!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
      document.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0 }))
    })
    return document.querySelector<HTMLElement>(`[data-menu-content="${which}"]`)
  }

  const gear = () => document.querySelector<HTMLElement>('header [data-settings-button]')

  test('an icon at 380 and 280 pixels, folded or not, with "<Module> settings" as its name, opening the modal', async () => {
    for (const [width, collapsed] of [[380, false], [280, false], [380, true], [280, true]] as const) {
      let opened = 0
      await header(width, collapsed, true, () => (opened += 1))
      expect(gear(), `${width} ${collapsed ? 'folded' : 'unfolded'}`).not.toBeNull()
      expect(gear()!.getAttribute('aria-label')).toBe('Factory settings')
      expect(gear()!.textContent).toBe('')
      /* The module's own menus are as the width says, gear or no gear. */
      if (!collapsed) expect(document.querySelector('[data-header-menus]')!.getAttribute('data-header-menus')).toBe(width < 300 ? 'icons' : 'words')
      await act(async () => gear()!.click())
      expect(opened).toBe(1)
      act(() => unmount?.())
      unmount = null
    }
  })

  test('at 200 pixels it is a Container row in the module’s "⋯", folded or not, and nowhere else', async () => {
    let opened = 0
    for (const collapsed of [false, true]) {
      await header(200, collapsed, true, () => (opened += 1))
      expect(gear()).toBeNull()
      /* One trigger holds the module's menus and the Container rows: no Container menu beside it. */
      expect(document.querySelector('[data-menu="frame"]')).toBeNull()
      const more = await openMenu('more')
      const rows = more!.querySelectorAll<HTMLElement>('[data-frame="settings"]')
      expect(rows).toHaveLength(1)
      expect(rows[0]!.textContent).toBe('Settings…')
      expect(rows[0]!.closest('[data-section]')!.getAttribute('data-section')).toBe('frame')
      await act(async () => rows[0]!.click())
      act(() => unmount?.())
      unmount = null
      document.body.innerHTML = ''
    }
    expect(opened).toBe(2)
  })

  test('at 220 and wider the gear is Settings, and the Container menu has no second one', async () => {
    for (const [width, collapsed] of [[380, false], [280, true], [220, false]] as const) {
      await header(width, collapsed, true, () => {})
      expect(gear(), `${width}`).not.toBeNull()
      const frame = await openMenu('frame')
      expect(frame!.querySelector('[data-frame="settings"]'), `${width}`).toBeNull()
      act(() => unmount?.())
      unmount = null
      document.body.innerHTML = ''
    }
  })

  test('a module that declared no settings still gets the gear, or its Container row under 220: its window has Providers & Consumers', async () => {
    for (const [width, collapsed] of [[380, false], [280, false], [380, true]] as const) {
      let opened = 0
      await header(width, collapsed, false, () => (opened += 1))
      expect(gear(), `${width} ${collapsed ? 'folded' : 'unfolded'}`).not.toBeNull()
      expect(gear()!.getAttribute('aria-label')).toBe('Factory settings')
      await act(async () => gear()!.click())
      expect(opened).toBe(1)
      act(() => unmount?.())
      unmount = null
      document.body.innerHTML = ''
    }
    await header(200, true, false, () => {})
    expect(gear()).toBeNull()
    const more = await openMenu('more')
    expect(more!.querySelector('[data-frame="settings"]')!.textContent).toBe('Settings…')
    act(() => unmount?.())
    unmount = null
    document.body.innerHTML = ''
  })
})

describe('opening at a setting, and a module that does not answer', () => {
  if (!inChild) return

  test('a target is scrolled to, focused and lit once the form is drawn', async () => {
    const { api } = fakeApi()
    await render(<UI.ModuleSettingsForm module="kehikot.factory" project={7} api={api} target="rounds" />)
    await act(async () => {})
    expect(field('rounds')!.getAttribute('data-lit')).toBe('true')
    expect(document.activeElement).toBe(field('rounds')!.querySelector('input'))
  })

  test('a read that does not come says the module is not answering, and Try again reads again', async () => {
    const { api } = fakeApi()
    let reads = 0
    const slow = { ...api, read: (module: string, project: number | null) => (++reads === 1 ? new Promise<SettingsAnswer>(() => {}) : api.read(module, project)) }
    await render(<UI.ModuleSettingsForm module="kehikot.factory" name="Factory" project={7} api={slow} readMs={30} />)
    await act(async () => void (await new Promise((done) => setTimeout(done, 60))))
    expect(document.querySelector('[data-settings-why]')!.textContent).toBe('Factory isn’t answering, so its settings could not be read. It may be busy or restarting. Try again in a moment.')
    await act(async () => document.querySelector<HTMLElement>('[data-settings-retry]')!.click())
    await act(async () => {})
    expect(reads).toBe(2)
    expect(field('rounds')).not.toBeNull()
  })

  test('readWithin answers what came first', async () => {
    const quick: SettingsAnswer = { ok: false, why: 'quick' }
    expect(await UI.readWithin(Promise.resolve(quick), 1000, 'Factory')).toBe(quick)
    expect(await UI.readWithin(new Promise(() => {}), 5, 'Factory')).toEqual({ ok: false, why: 'Factory isn’t answering, so its settings could not be read. It may be busy or restarting. Try again in a moment.' })
  })
})
