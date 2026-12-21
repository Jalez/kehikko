import type { Note } from './SettingsField.tsx'
import { Cable, FileJson, SlidersHorizontal } from 'lucide-react'
import { ModeChoice, useDevelopment } from './Development.tsx'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Loading } from '@/components/ui/loading.tsx'

import { Button } from '@/components/ui/button.tsx'
import {
  notAnswering, SETTINGS_READ_MS,
  savedSaid,
  type SetAnswer,
  type SettingField,
  type SettingsAnswer,
  type SettingsListed
} from '@/shared/moduleSettings.ts'
import { AgentsMayReload, AgentsMayRestart } from './Reloading.tsx'
import { ModuleIcon } from './ModuleIcon.tsx'
import { ConnectionsTab, type ConnectionsProps } from './Connections.tsx'
import { SettingsPages, SettingsWindow, type WindowPage } from './SettingsWindow.tsx'
import { settingsTitle } from '@/shared/agentSettings.ts'
import type { ModuleScope } from 'kehikot-module-protocol'
import { scopeTooltip, type ContainerScope } from '@/shared/scope.ts'
import { ScopeControl, ScopeIcon } from './Scope.tsx'
import { revealTarget } from '@/host/settingsTarget.ts'
import { settingsFileOpener } from '@/host/settingsFileOpener.ts'
import { Field, FileDialog } from './SettingsField.tsx'

/**
 * A module's settings, drawn from what it declared (`declares.settings`, protocol 2.15.0) and
 * changed through the module's own door, one change at a time: the module writes, and says
 * "saved" or why not. This page holds no value of its own between reads. Reached from the gear in
 * a container's header and the Container menu's "Settings…" (the module's settings window, with its scope and
 * connections), and the same window from `openModuleSettings` (its row in Kehikko modules). Rules and
 * words: `shared/moduleSettings.ts`.
 */

/* ------------------------------------------------------------------ *
 * Asking the host
 * ------------------------------------------------------------------ */

export interface SettingsApi {
  list(): Promise<readonly SettingsListed[]>
  read(module: string, project: number | null): Promise<SettingsAnswer>
  set(module: string, project: number | null, key: string, value: unknown): Promise<SetAnswer>
  file(module: string, project: number | null): Promise<{ ok: true; path: string; file: string; text: string } | { ok: false; why: string }>
}

async function post<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store', signal })
  const read = (await response.json().catch(() => null)) as T | null
  if (read === null) throw new Error('Kehikot did not answer.')
  return read
}

const said = (error: unknown) => ({ ok: false as const, why: error instanceof Error ? error.message : 'Kehikot did not answer.' })

export const HOST_SETTINGS_API: SettingsApi = {
  list: async () => (await post<{ modules?: SettingsListed[] }>('/host/module-settings/list', {})).modules ?? [],
  read: (module, project) => post<SettingsAnswer>('/host/module-settings', { module, project }).catch(said),
  set: (module, project, key, value) => post<SetAnswer>('/host/module-settings/set', { module, project, key, value }).catch(said),
  file: (module, project) => post<{ ok: true; path: string; file: string; text: string } | { ok: false; why: string }>('/host/module-settings/file', { module, project }).catch(said),
}

/* ------------------------------------------------------------------ *
 * The project a form is for, and whether a module can open a file
 * ------------------------------------------------------------------ */

export interface SettingsProject {
  id: number
  name: string
}

/* ------------------------------------------------------------------ *
 * The form
 * ------------------------------------------------------------------ */

/**
 * A read that has not come within `ms` is answered "not answering", so the form never spins without
 * end: the host gives a module a few seconds, and a host that is itself held up is waited for no
 * longer than this.
 */
export function readWithin(read: Promise<SettingsAnswer>, ms: number, name: string): Promise<SettingsAnswer> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<SettingsAnswer>((done) => {
    timer = setTimeout(() => done({ ok: false, why: notAnswering(name) }), ms)
  })
  return Promise.race([read, late]).finally(() => clearTimeout(timer))
}

type ModuleSettingsFormProps = {
  module: string
  /** The project's id; null for a module whose settings are all machine settings, or none open. */
  project: number | null
  api?: SettingsApi
  /** The file was put in a module that opens files: the caller may close itself. */
  onOpened?(): void
  /** The module's name, for "<name> isn't answering"; its id when absent. */
  name?: string
  /** The setting to scroll to, focus and light once the form is drawn (`settings.open`, protocol 2.90.0). */
  target?: string | null
  /** How long a read is waited for; for tests. */
  readMs?: number
}

function useSettingsForm({ module, project, api = HOST_SETTINGS_API, name, target = null, readMs = SETTINGS_READ_MS }: ModuleSettingsFormProps) {
  const [answer, setAnswer] = useState<SettingsAnswer | null>(null)
  const [attempt, setAttempt] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const [notes, setNotes] = useState<Record<string, Note>>({})
  const [busy, setBusy] = useState<readonly string[]>([])
  const [shown, setShown] = useState<{ file: string; text: string } | null>(null)
  const [fileWhy, setFileWhy] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setAnswer(null)
    void readWithin(api.read(module, project), readMs, name ?? module).then((read) => {
      if (live) setAnswer(read)
    })
    return () => {
      live = false
    }
  }, [api, module, project, readMs, name, attempt])

  /* Once the form is drawn, the setting a module's page asked for is shown: scrolled to, focused, lit. */
  const drawn = answer?.ok === true
  useEffect(() => {
    if (drawn && target && root.current) revealTarget(root.current, target)
  }, [drawn, target])

  const change = useCallback(
    async (field: SettingField, value: unknown) => {
      setBusy((was) => [...was, field.key])
      const came = await api.set(module, project, field.key, value)
      setBusy((was) => was.filter((key) => key !== field.key))
      setNotes((was) => ({ ...was, [field.key]: savedSaid(came) }))
      if (!('ok' in came) && came.outcome === 'saved' && came.values) {
        const values = came.values
        setAnswer((was) => (was?.ok ? { ...was, values } : was))
      }
    },
    [api, module, project],
  )

  return { answer, setAttempt, root, notes, busy, shown, setShown, fileWhy, setFileWhy, change, api }
}

export function ModuleSettingsForm(props: ModuleSettingsFormProps) {
  const { module, project, onOpened } = props
  const { answer, setAttempt, root, notes, busy, shown, setShown, fileWhy, setFileWhy, change, api } = useSettingsForm(props)

  if (answer === null) return <Loading className="text-sm" label="Reading the settings…" />
  if (!answer.ok)
    return (
      <div className="flex min-w-0 flex-col items-start gap-2">
        <p className="text-muted-foreground text-sm" data-settings-why>
          {answer.why}
        </p>
        <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)} data-settings-retry>
          Try again
        </Button>
      </div>
    )

  const openFile = async () => {
    setFileWhy(null)
    const got = await api.file(module, project)
    if (!got.ok) return setFileWhy(got.why)
    if (settingsFileOpener()?.(got.path)) return onOpened?.()
    setShown({ file: got.file, text: got.text })
  }

  return (
    <div ref={root} className="flex min-w-0 flex-col gap-4" data-module-settings={module}>
      {answer.problem ? (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs" data-settings-problem>
          {answer.problem}
        </p>
      ) : null}
      {answer.fields.map((field) => (
        <Field
          key={field.key}
          field={field}
          value={answer.values[field.key]}
          note={notes[field.key] ?? null}
          busy={busy.includes(field.key)}
          onChange={(value) => void change(field, value)}
        />
      ))}
      {answer.file ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 border-t pt-3">
          <Button variant="outline" size="sm" onClick={() => void openFile()} data-settings-open-file>
            <FileJson aria-hidden />
            Open the file
          </Button>
          <span className="text-muted-foreground min-w-0 truncate font-mono text-[11px]" title={answer.file}>
            {answer.file}
          </span>
          <span className="text-muted-foreground w-full text-[11px]">{answer.name} writes this file; change it here, not by hand.</span>
          {fileWhy ? <span className="text-destructive w-full text-xs">{fileWhy}</span> : null}
        </div>
      ) : null}
      <FileDialog shown={shown} name={answer.name} onClose={() => setShown(null)} />
    </div>
  )
}

/* ------------------------------------------------------------------ *
 * The modal, and how it is reached
 * ------------------------------------------------------------------ */

/** Where this module runs from, when it has a folder of the person's: follow the switch, always the folder, always the release. */
function RunsFromChoice({ module, name }: { module: string; name: string }) {
  const { state, change } = useDevelopment()
  const one = state?.modules.find((entry) => entry.id === module)
  if (!one?.folder) return null
  return (
    <div className="flex items-center justify-between gap-3 text-xs" data-runs-from-choice={module}>
      <span className="text-muted-foreground">Where {name} runs from</span>
      <ModeChoice one={one} change={change} />
    </div>
  )
}

export function ModuleSettingsDialog({
  open,
  onOpenChange,
  module,
  name,
  project,
  api,
  hasSettings = true,
  connections = null,
  scope = null,
  target = null,
}: {
  open: boolean
  onOpenChange(open: boolean): void
  module: string
  name: string
  project: SettingsProject | null
  api?: SettingsApi
  /** Whether the module declared settings: the "Settings" tab is drawn only then. */
  hasSettings?: boolean
  /**
   * The module's connections on the open kehikko (`shared/connections.ts`): the "Providers & Consumers"
   * tab. Null, there is no kehikko open, and no tab.
   */
  connections?: ConnectionsProps | null
  /**
   * The container's scope on the open kehikko (protocol 2.29.0): drawn beside the title and as the
   * "Scope" control at the top, above both tabs. `onPick` is the person's pick among the scopes the
   * module lists; absent, the control is read-only. Null: no container of it is open, nothing drawn.
   */
  scope?: { value: ContainerScope; onPick?(scope: ModuleScope): void } | null
  /** The setting to open at (`settings.open`, protocol 2.90.0): the Settings tab, scrolled to it. */
  target?: string | null
}) {
  const pages: WindowPage[] = [
    ...(hasSettings ? [{ key: 'settings', title: 'Settings', icon: SlidersHorizontal }] : []),
    ...(connections ? [{ key: 'connections', title: 'Providers & Consumers', icon: Cable }] : []),
  ]
  const [tab, setTab] = useState<string>(pages[0]?.key ?? 'settings')
  /* A module asking for one setting brings the Settings page forward, whichever page was showing. */
  useEffect(() => {
    if (target) setTab('settings')
  }, [target])
  const shown = pages.some((one) => one.key === tab) ? tab : (pages[0]?.key ?? 'settings')
  return (
    <SettingsWindow
      open={open}
      onOpenChange={onOpenChange}
      scope="module"
      attrs={{ 'data-module-settings-dialog': module }}
      icon={<ModuleIcon id={module} name={name} className="text-muted-foreground size-4" />}
      title={settingsTitle('module', name)}
      context={
        scope ? (
          <span data-testid="settings-scope" data-scope={scope.value.active} title={scopeTooltip(scope.value)} className="text-muted-foreground inline-flex shrink-0 items-center gap-1 rounded border px-1 text-[10px] font-normal">
            <ScopeIcon scope={scope.value.active} />
            {scope.value.name}
            <span className="sr-only"> scope ({scope.value.isDefault ? 'default' : 'changed'})</span>
          </span>
        ) : null
      }
      lead={
        shown === 'settings'
          ? `${project ? `For ${project.name}. ` : ''}Each change is saved by ${name} as you make it.`
          : `How ${name} and the other modules on this kehikko affect each other.`
      }
      wide={pages.length > 1}
    >
      {/* The scope and where it runs from stay put above the pages; only the page scrolls. */}
      <SettingsPages
        label={`${name} settings sections`}
        scope="module"
        pages={pages}
        page={shown}
        onPage={setTab}
        above={
          scope || open ? (
            <>
              {scope ? <ScopeControl module={module} scope={scope.value} onPick={scope.onPick} /> : null}
              {open ? <RunsFromChoice module={module} name={name} /> : null}
              {open ? <AgentsMayReload module={module} name={name} /> : null}
              {open ? <AgentsMayRestart module={module} name={name} /> : null}
            </>
          ) : null
        }
        empty={!scope ? <p className="text-muted-foreground text-xs">{name} has no settings, and no kehikko is open.</p> : null}
      >
        {(key) =>
          !open || key !== shown ? null : key === 'settings' ? (
            <ModuleSettingsForm module={module} name={name} target={target} project={project?.id ?? null} api={api} onOpened={() => onOpenChange(false)} />
          ) : (
            <ConnectionsTab module={module} {...connections!} />
          )
        }
      </SettingsPages>
    </SettingsWindow>
  )
}
