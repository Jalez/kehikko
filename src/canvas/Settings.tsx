import { Bell, Blocks, CircleDot, FolderGit2, Hammer, Laptop, MessagesSquare, Network, Palette, Plug, PlugZap, LayoutGrid, Sparkles } from 'lucide-react'
import { useEffect, useState, type ComponentProps } from 'react'
import { Loading } from '@/components/ui/loading.tsx'
import { lazyPage } from './lazyPage.tsx'

import { chordSaid, type HostScope, scopeLead, SECTION_SCOPE, settingsTitle, type SettingsAnswer, type SettingsSection } from '@/shared/agentSettings.ts'
import { isSettingsChord, onMac, onOpenModuleSettings, onOpenProjectSettings, onOpenSettings } from '@/host/openSettings.ts'
import { AUTO_UPDATES } from '@/shared/autoUpdates.ts'
import { PROJECT_TRACKERS_PAGE } from '@/shared/settingsPlaces.ts'
import { DevelopmentSetting } from './Development.tsx'
import { LidClosedSettings } from './LidClosedSettings.tsx'
import { fetchSettings, postSettings, useAgentSettings, type Change } from '@/host/settingsClient.ts'
import type { TrackersDoor } from './TrackerSettings.tsx'
import { revealTarget } from '@/host/settingsTarget.ts'
import { SettingsPages, SettingsWindow, type IconLike, type WindowPage } from './SettingsWindow.tsx'
import { Heading, Rows, SettingTrouble, SwitchRow } from './settingsKit.tsx'
import { KEHIKKO_SECTION_SAID, KehikkoPage, kehikkoSectionsOf, type KehikkoRef, type RenameResult } from './KehikkoSettings.tsx'
import type { KehikkoSection } from '@/shared/kehikkoSettings.ts'
import { onOpenKehikkoSettings } from '@/host/kehikkoSettingsClient.ts'
import { onOpenKehikkoSkills } from '@/host/kehikkoSkills.ts'
import { AppearanceSettings } from './AppearanceSettings.tsx'
import { About, KehikotMark } from './SettingsAbout.tsx'
import { Section, type SectionKey } from './SettingsSections.tsx'
import { BASE_BRANCH_DOOR, CheckoutCareSettings, ProjectModules, ProjectParents, ProjectSettings, ProjectTrackers, type BaseBranchDoor, type SettingsProject } from './SettingsProject.tsx'

/* The settings client is `host/settingsClient.ts`, so a module's Tools and Skills windows
   need not import this one back; the page reads it from here too. */
export { fetchSettings, postSettings } from '@/host/settingsClient.ts'
/* The pages are beside this file: the project's (`SettingsProject.tsx`), the app's drawn from the agent
   setup (`SettingsSections.tsx`) and About (`SettingsAbout.tsx`). */
export { KEEP_RUNNING, ProjectParents, type BaseBranchDoor, type SettingsProject } from './SettingsProject.tsx'
export { PROTOCOL_MEANING } from './SettingsAbout.tsx'

/**
 * The host's settings windows: the app's, a project's and one kehikko's, each drawn on the one
 * settings window (`SettingsWindow.tsx`) and holding only its own scope's settings
 * (`SettingsScope` in `shared/agentSettings.ts`). The person's words: settings live with what they
 * are about. A setting sits in the window of the scope it is stored at; the window's title says
 * whose settings these are and its one sentence what they affect (`scopeLead`). A module's own
 * settings are the module's own window (`ModuleSettingsDialog`, from its container's menu).
 * (`shared/agentSettings.ts` has the shape and the words of the agent setup,
 * `server/agents/agentSync.ts` what is done with it.) Whether the person's agent uses every module's tools and skills
 * outside Kehikot is the agent module's own setting (protocol 2.91.0,
 * `agent.setup`): the Module tools and Skills sections show what is set up, and
 * say where it is chosen.
 *
 * Three pieces, here and beside it so the words stay together:
 *
 *  - `AgentSettingsHost`, mounted once by the page: opens the window a link asks for —
 *    the app's for the gear in the strip, ⌘, (Ctrl+, off a Mac), a module's Tools or
 *    Skills window, the sync's line in the Inbox and the desktop shell's own event;
 *    a project's for the gear on its row in the projects menu (`openProjectSettings`, the open
 *    project or another); and a kehikko's for
 *    `openKehikkoSettings` (the gear on a row of the kehikko menu). `openSettings(section,
 *    target)` opens the window of the section's scope.
 *  - `SettingsDialog` and its body: one scope's pages, a nav when it has more than one,
 *    and one page at a time — a summary card, then each setting as a row with its switch.
 *    A change is sent as it is made and said "Saved"; there is no Save button for a switch.
 *  - `KeptBySettings` (`./KeptBySettings.tsx`): the line a module's Tools or Skills window shows.
 *
 * Every state is a word, never a colour alone; every switch has its label, the
 * nav is a tab list a keyboard walks with the arrows, and focus is always ringed.
 */

/** The page each window opens at until a link or the person picks another. */
const FIRST_PAGE: Record<HostScope, SettingsSection> = { app: 'tools', project: 'project', kehikko: 'kehikko-general' }

/** Mounted once by the page: ⌘, and the window wherever one is asked for. */
export function AgentSettingsHost({
  load = fetchSettings,
  save = postSettings,
  project = null,
  projects = [],
  modules = [],
  trackers = null,
  kehikot = [],
  kehikko = null,
  onRename = async () => ({ ok: false, why: 'Kehikot cannot rename a kehikko here.' }),
  kehikkoApi,
}: {
  kehikkoApi?: KehikkoApi
  load?: typeof fetchSettings
  save?: typeof postSettings
  /** The open project: a project's window is its own unless a row's gear named another. */
  project?: SettingsProject | null
  /** Every project the page knows, for the gear on a row of the projects menu. */
  projects?: readonly SettingsProject[]
  modules?: readonly ModuleRef[]
  /** The open project's tracker reading, for its Trackers page; null with no project open. */
  trackers?: TrackersDoor | null
  /** Every kehikko the page knows, for a link that names one (the gear on a kehikko menu row). */
  kehikot?: readonly KehikkoRef[]
  /** The kehikko on screen: a kehikko's window is its own unless a link named another. */
  kehikko?: KehikkoRef | null
  onRename?(id: number, name: string): Promise<RenameResult>
} = {}) {
  const [open, setOpen] = useState(false)
  /* Which window is open: the app's, the project's or a kehikko's. */
  const [scope, setScope] = useState<HostScope>('app')
  /* The page each window shows, kept while the page is open. */
  const [pages, setPages] = useState<Record<HostScope, SettingsSection>>(FIRST_PAGE)
  /* Which kehikko a link named; null is the one on screen. */
  const [named, setNamed] = useState<number | null>(null)
  /* Which project a row's gear named; null is the open one. */
  const [namedProject, setNamedProject] = useState<number | null>(null)
  /* The control a link named, until it has been shown. */
  const [target, setTarget] = useState<string | null>(null)

  useEffect(() => {
    const show = (at: SettingsSection | null, fallback: HostScope, kehikkoId: number | null, to: string | null, projectId: number | null = null) => {
      const into = at ? SECTION_SCOPE[at] : fallback
      setScope(into)
      if (at) setPages((was) => ({ ...was, [into]: at }))
      setNamed(kehikkoId)
      setNamedProject(projectId)
      setTarget(to)
      setOpen(true)
    }
    const off = [
      onOpenSettings((at, to) => show(at, 'app', null, to)),
      onOpenProjectSettings((id) => show('project', 'project', null, null, id)),
      onOpenKehikkoSettings((link) => show(`kehikko-${link.section ?? 'general'}`, 'kehikko', link.kehikko, link.target)),
      onOpenKehikkoSkills(() => show('kehikko-skills', 'kehikko', null, null)),
      /* A module's own window opens instead of this one, never over it ("Open <name>'s settings"). */
      onOpenModuleSettings(() => {
        setOpen(false)
        setTarget(null)
      }),
    ]
    return () => off.forEach((one) => one())
  }, [])

  /* ⌘, on a Mac, Ctrl+, elsewhere — in a text field too, where it types nothing. The app's window. */
  useEffect(() => {
    const mac = onMac()
    const onKey = (event: KeyboardEvent) => {
      if (!isSettingsChord(event, mac)) return
      event.preventDefault()
      setScope('app')
      setNamed(null)
      setOpen(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const shownKehikko = (named !== null ? kehikot.find((one) => one.id === named) : null) ?? kehikko
  /* Another project's window has its Project page only: the Trackers page reads the open project's trackers. */
  const shownProject = (namedProject !== null ? projects.find((one) => one.id === namedProject) : null) ?? project
  const shownTrackers = shownProject?.id === project?.id ? trackers : null

  return (
    <SettingsDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) setTarget(null)
      }}
      load={load}
      save={save}
      scope={scope}
      section={pages[scope]}
      onSection={(page) => setPages((was) => ({ ...was, [SECTION_SCOPE[page]]: page }))}
      project={shownProject}
      modules={modules}
      trackers={shownTrackers}
      kehikko={shownKehikko}
      onRename={onRename}
      kehikkoApi={kehikkoApi}
      target={target}
      onTargetShown={() => setTarget(null)}
    />
  )
}

/** A registered module, as the app's Appearance page lists its sounds. */
export type ModuleRef = {
  id: string
  name: string
  icon?: string | null
  events?: readonly { id: string; says: string; state: 'working' | 'attention' | 'done'; sound?: string }[]
}

/* Connected apps is loaded when its page is opened: the page's first load does not carry it. */
const ConnectedAppsPage = lazyPage(() => import('./ConnectedApps.tsx').then((module) => module.ConnectedAppsPage), {
  failed: 'Connected apps could not be loaded: Kehikot may have been updated since this window opened.',
  reload: 'Reload',
})

const SECTION_SAID: Record<Exclude<SettingsSection, `kehikko-${string}`>, { title: string; icon: IconLike }> = {
  tools: { title: 'Module tools', icon: Plug },
  skills: { title: 'Skills', icon: Sparkles },
  hook: { title: 'Conversations', icon: MessagesSquare },
  notices: { title: 'Trackers', icon: Bell },
  modules: { title: 'Modules', icon: Blocks },
  apps: { title: 'Connected apps', icon: PlugZap },
  computer: { title: 'This computer', icon: Laptop },
  development: { title: 'Development', icon: Hammer },
  appearance: { title: 'Appearance', icon: Palette },
  about: { title: 'About', icon: KehikotMark },
  project: { title: 'Base branch', icon: FolderGit2 },
  /* "Spaces that run their sub-spaces", short enough for the nav's 208 pixels (#700). */
  runs: { title: 'Sub-space runs', icon: Network },
  trackers: { title: PROJECT_TRACKERS_PAGE, icon: CircleDot },
}

/** A page's title and icon in the nav. */
function pageSaid(page: SettingsSection): { title: string; icon: IconLike } {
  if (page.startsWith('kehikko-')) return KEHIKKO_SECTION_SAID[page.slice('kehikko-'.length) as KehikkoSection]
  return SECTION_SAID[page as keyof typeof SECTION_SAID]
}

/** The pages of one scope's window, as its nav lists them. */
export function pagesOf(
  scope: HostScope,
  {
    answer,
    project,
    trackers,
    kehikko,
  }: {
    answer: SettingsAnswer | null
    project: SettingsProject | null
    trackers: TrackersDoor | null
    kehikko: KehikkoRef | null
  },
): SettingsSection[] {
  switch (scope) {
    case 'app':
      return ['tools', 'skills', 'hook', ...(answer?.notices || answer?.github ? (['notices'] as const) : []), 'modules', 'apps', 'computer', 'development', 'appearance', 'about']
    case 'project':
      return [...(project ? (['project'] as const) : []), ...(project && !project.home && !project.missing ? (['runs'] as const) : []), ...(trackers ? (['trackers'] as const) : [])]
    case 'kehikko':
      return kehikko ? kehikkoSectionsOf(kehikko).map((one) => `kehikko-${one}` as const) : []
  }
}

/** The name a window's title says: the project's or the kehikko's; the app's window has none. */
function scopeName(scope: HostScope, project: SettingsProject | null, kehikko: KehikkoRef | null): string | null {
  return scope === 'project' ? (project?.name ?? null) : scope === 'kehikko' ? (kehikko?.name ?? null) : null
}

const SCOPE_ICON: Record<HostScope, IconLike> = { app: KehikotMark, project: FolderGit2, kehikko: LayoutGrid }

/** When the settings are read again after a change of them: what the sync finds is in by then. */
export const SYNC_SETTLES_MS = [1_500, 4_000, 10_000] as const

export function SettingsDialog({
  open,
  onOpenChange,
  load = fetchSettings,
  save = postSettings,
  scope: givenScope,
  section: given,
  onSection: setGiven,
  project = null,
  baseBranch = BASE_BRANCH_DOOR,
  modules = [],
  target = null,
  onTargetShown,
  trackers = null,
  kehikko = null,
  onRename,
  kehikkoApi,
}: {
  kehikkoApi?: KehikkoApi
  /** The open project's tracker reading, for its Trackers page. */
  trackers?: TrackersDoor | null
  open: boolean
  onOpenChange(open: boolean): void
  /** A control to scroll to, focus and light once its page shows (`openSettings(section, target)`). */
  target?: string | null
  onTargetShown?(): void
  load?: typeof fetchSettings
  save?: typeof postSettings
  /** Whose window this is; the scope of `section` when not given. */
  scope?: HostScope
  /** Which page is shown; the dialog keeps its own when not given. */
  section?: SettingsSection
  onSection?(section: SettingsSection): void
  /** The open project, whose window this is when the scope is the project's. */
  project?: SettingsProject | null
  baseBranch?: BaseBranchDoor
  modules?: readonly ModuleRef[]
  /** The kehikko whose window this is when the scope is a kehikko's. */
  kehikko?: KehikkoRef | null
  onRename?(id: number, name: string): Promise<RenameResult>
}) {
  const scope = givenScope ?? (given ? SECTION_SCOPE[given] : 'app')
  /* The agent setup's answer is read for the windows that show it: the app's and the project's. */
  const { answer, trouble, busy, saved, read, change } = useAgentSettings(open && scope !== 'kehikko', load, save)
  const [own, setOwn] = useState<SettingsSection>(FIRST_PAGE[scope])
  const section = given ?? own
  const setSection = setGiven ?? setOwn

  /*
   * A link named a control: show it as soon as it is on the page. What draws it may still be reading
   * (the answer, a kehikko's agents), so it is looked for again for a while.
   */
  useEffect(() => {
    if (!open || !target) return
    let tries = 0
    let every: ReturnType<typeof setInterval> | undefined
    const look = () => {
      if (revealTarget(document, target)) {
        clearInterval(every)
        onTargetShown?.()
      } else if (++tries > 60) clearInterval(every)
    }
    const frame = requestAnimationFrame(() => {
      look()
      if (tries > 0) every = setInterval(look, 100)
    })
    return () => {
      cancelAnimationFrame(frame)
      clearInterval(every)
    }
  }, [open, target, answer, section, onTargetShown])

  /*
   * What the sync finds lands a moment after a change: read again a few times after one, and when the window comes
   * back to the front. Never on a clock while nothing was changed — an open window read every 4 s, answered as before.
   */
  useEffect(() => {
    if (!open || scope === 'kehikko' || saved === 0) return
    const after = SYNC_SETTLES_MS.map((ms) => setTimeout(() => void read(), ms))
    return () => after.forEach(clearTimeout)
  }, [open, read, scope, saved])
  useEffect(() => {
    if (!open || scope === 'kehikko') return
    const back = () => void read()
    window.addEventListener('focus', back)
    return () => window.removeEventListener('focus', back)
  }, [open, read, scope])

  const name = scopeName(scope, project, kehikko)
  const Icon = SCOPE_ICON[scope]
  const wide = pagesOf(scope, { answer, project, trackers, kehikko }).length > 1

  return (
    <SettingsWindow
      open={open}
      onOpenChange={onOpenChange}
      scope={scope}
      icon={<Icon className="text-muted-foreground size-4" />}
      title={settingsTitle(scope, name)}
      lead={scopeLead(scope, name)}
      wide={wide}
    >
      <SettingsBody
        scope={scope}
        answer={answer}
        trouble={trouble}
        busy={busy}
        saved={saved}
        section={section}
        onSection={setSection}
        onChange={(what) => void change(what)}
        onClose={() => onOpenChange(false)}
        project={project}
        baseBranch={baseBranch}
        modules={modules}
        trackers={trackers}
        kehikko={kehikko}
        onRename={onRename}
        kehikkoApi={kehikkoApi}
        open={open}
      />
    </SettingsWindow>
  )
}

/** What a window with no page says: the project or kehikko it is for is not open. */
const NOTHING_IN: Record<HostScope, string> = {
  app: '',
  project: 'No project is open, so there are no project settings to show.',
  kehikko: 'No kehikko is open, so there are no kehikko settings to show.',
}

/** A window's inside: one scope's pages, drawn from one answer. Exported for tests. */
export function SettingsBody({
  scope: givenScope,
  answer,
  trouble = null,
  busy,
  saved = 0,
  section,
  onSection,
  onChange,
  onClose = () => {},
  project = null,
  baseBranch = BASE_BRANCH_DOOR,
  modules = [],
  trackers = null,
  kehikko = null,
  onRename = async () => ({ ok: false, why: 'Kehikot cannot rename a kehikko here.' }),
  open = true,
  kehikkoApi,
}: {
  /** Whose window this is; the scope of `section` when not given. */
  scope?: HostScope
  kehikkoApi?: KehikkoApi
  /** The open project's tracker reading, for its Trackers page; null with no project open. */
  trackers?: TrackersDoor | null
  answer: SettingsAnswer | null
  trouble?: string | null
  busy: boolean
  /** How many changes were taken; each new one says "Saved" for a moment. */
  saved?: number
  section: SettingsSection
  onSection(section: SettingsSection): void
  onChange(what: Change): void
  onClose?(): void
  project?: SettingsProject | null
  baseBranch?: BaseBranchDoor
  /** The modules the host knows, for a sound of one module's own on Appearance. */
  modules?: readonly ModuleRef[]
  kehikko?: KehikkoRef | null
  onRename?(id: number, name: string): Promise<RenameResult>
  /** Whether the window is open: a kehikko's skills read only then. */
  open?: boolean
}) {
  const scope = givenScope ?? SECTION_SCOPE[section]
  const every = pagesOf(scope, { answer, project, trackers, kehikko })
  const shown: SettingsSection = every.includes(section) ? section : (every[0] ?? section)
  const problems = answer?.status.problems.length ?? 0
  const page: Omit<PageProps, 'page'> = { shown, answer, trouble, onChange, onClose, project, baseBranch, modules, trackers, kehikko, onRename, open, kehikkoApi }
  const pages: WindowPage[] = every.map((key) => ({
    key,
    ...pageSaid(key),
    ...(key === 'tools' && problems > 0
      ? {
          note: (
            <span className="ml-auto rounded-full bg-amber-500/15 px-1.5 text-[10px] text-amber-800 tabular-nums dark:text-amber-300">
              {problems}
              <span className="sr-only"> left alone</span>
            </span>
          ),
        }
      : {}),
  }))

  return (
    <SettingsPages
      label={settingsTitle(scope, scopeName(scope, project, kehikko))}
      scope={scope}
      pages={pages}
      page={shown}
      onPage={(value) => onSection(value as SettingsSection)}
      busy={busy}
      saved={saved}
      above={trouble && scope !== 'kehikko' ? <SettingTrouble>{trouble}</SettingTrouble> : null}
      empty={<p className="text-muted-foreground text-sm" data-settings-empty={scope}>{NOTHING_IN[scope]}</p>}
      foot={
        scope === 'app' ? (
          <p className="text-muted-foreground mt-auto hidden px-4 pt-3 pb-4 text-[11px] sm:block">
            Open Settings with <kbd className="bg-background rounded border px-1 font-sans">{chordSaid(onMac())}</kbd>
          </p>
        ) : null
      }
    >
      {(key) => <PageView page={key as SettingsSection} {...page} />}
    </SettingsPages>
  )
}

interface PageProps {
  /** The page this is. */
  page: SettingsSection
  /** The page shown now: some pages draw only while they are. */
  shown: SettingsSection
  answer: SettingsAnswer | null
  trouble: string | null
  onChange(what: Change): void
  onClose(): void
  project: SettingsProject | null
  baseBranch: BaseBranchDoor
  modules: readonly ModuleRef[]
  trackers: TrackersDoor | null
  kehikko: KehikkoRef | null
  onRename(id: number, name: string): Promise<RenameResult>
  open: boolean
  kehikkoApi: KehikkoApi | undefined
}

/** What one page of a window holds. */
function PageView({ page, shown, answer, trouble, onChange, onClose, project, baseBranch, modules, trackers, kehikko, onRename, open, kehikkoApi }: PageProps) {
  if (page.startsWith('kehikko-')) {
    if (shown !== page || !kehikko) return null
    return <KehikkoPage kehikko={kehikko} section={page.slice('kehikko-'.length) as KehikkoSection} active={open} onRename={onRename} {...kehikkoApi} />
  }
  switch (page) {
    case 'about':
      return <About onClose={onClose} />
    case 'appearance':
      /* Only while it is shown: its controls are nobody else's to find. */
      return shown === 'appearance' ? <AppearanceSettings onChange={onChange} modules={modules} /> : null
    case 'trackers':
      return <ProjectTrackers door={trackers} projectName={project?.name ?? null} projectId={project?.id ?? null} />
    case 'project':
      return project ? (
        <>
          <ProjectSettings project={project} door={baseBranch} />
          <ProjectModules project={project} answer={answer} onChange={onChange} />
          <CheckoutCareSettings answer={answer} onChange={onChange} />
        </>
      ) : null
    case 'runs':
      return project ? <ProjectParents project={project} /> : null
    case 'modules':
      return <ModulesPage answer={answer} onChange={onChange} />
    case 'apps':
      return shown === 'apps' ? (
        <ConnectedAppsPage />
      ) : null
    case 'computer':
      /* Only while it is shown: it reads the app's shell while it is on screen. */
      return shown === 'computer' ? <ComputerPage /> : null
    case 'development':
      /* Where the official modules run from: Kehikot's releases, or your own folders. Machine-wide. */
      return shown === 'development' ? <DevelopmentPage /> : null
  }
  if (answer) return <Section which={page as SectionKey} answer={answer} onChange={onChange} />
  return !trouble ? <Loading className="text-sm" label="Reading the settings…" /> : null
}

/** App › This computer: what Kehikot does to the machine itself, kept by the desktop app. */
function ComputerPage() {
  return (
    <>
      <Heading id="computer" lead="What Kehikot does to this computer itself. The Kehikot app keeps these, and undoes them when it quits.">
        This computer
      </Heading>
      <LidClosedSettings />
    </>
  )
}

/** How the Kehikko pages read and write; for tests. */
export type KehikkoApi = Pick<ComponentProps<typeof KehikkoPage>, 'load' | 'save' | 'skills'>

/**
 * App › Modules: how modules are kept on this computer — updated by themselves — and where each
 * module's own settings are.
 */
function ModulesPage({ answer, onChange }: { answer: SettingsAnswer | null; onChange(what: Change): void }) {
  return (
    <>
      <Heading id="modules" lead="How Kehikot keeps your modules on this computer. Install, update, stop or uninstall one from Kehikko modules in the bar.">
        Modules
      </Heading>
      {answer?.updates ? (
        <Rows>
          {/* Machine-wide, like the rest of this window; mirrored at the top of the Updates menu. */}
          <div data-auto-updates-setting>
            <SwitchRow label={AUTO_UPDATES.label} description={AUTO_UPDATES.description} checked={answer.updates.auto} onChange={(auto) => onChange({ updates: { auto } })} />
          </div>
        </Rows>
      ) : !answer ? (
        <Loading className="text-sm" label="Reading the settings…" />
      ) : null}
      <p className="text-muted-foreground text-xs leading-relaxed" data-modules-own>
        A module’s own settings are in its own settings window: open it from the menu in its container’s header, or from “Settings…” on its row in Kehikko modules.
      </p>
    </>
  )
}

/** App › Development: where the official modules run from. */
function DevelopmentPage() {
  return (
    <>
      <Heading id="development" lead="Whether modules run from Kehikot’s releases or from your own folders, and where each one runs from now.">
        Development
      </Heading>
      <DevelopmentSetting />
    </>
  )
}
