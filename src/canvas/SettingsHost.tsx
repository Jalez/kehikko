import type { SpaceNode } from 'kehikot-module-protocol'
import { AgentSpace } from '@/host/primaryStore.ts'
import { useContext, useEffect, useMemo, useState } from 'react'

import { FIRST_PAGE, type HostScope, SECTION_SCOPE, type SettingsSection } from '@/shared/agentSettings.ts'
import { settingsLayout, onOpenSpaceSettings, isSettingsChord, onMac, onOpenModuleSettings, onOpenProjectSettings, onOpenSettings } from '@/host/openSettings.ts'
import { fetchSettings, postSettings } from '@/host/settingsClient.ts'
import { onOpenKehikkoSettings } from '@/host/kehikkoSettingsClient.ts'
import { onOpenKehikkoSkills } from '@/host/kehikkoSkills.ts'
import type { KehikkoRef, RenameResult } from './KehikkoSettings.tsx'
import { lazyWindow, windowSaid } from './lazyPage.tsx'
import type { KehikkoApi, ModuleRef } from './Settings.tsx'
import type { SettingsProject } from './SettingsProject.tsx'
import type { TrackersDoor } from './TrackerSettings.tsx'

/**
 * What opens the host's settings windows (`Settings.tsx`). It is part of the page's first load and the windows are
 * not: they are fetched when one is first opened. So this imports only their types, or they are back in the first
 * load (`dev/scoreboard/budgets.json`, page-bundle).
 */
const SettingsDialog = lazyWindow(() => import('./Windows.ts').then((module) => module.SettingsDialog), windowSaid('Settings'))

/* ⌘, on a Mac, Ctrl+, elsewhere, including in text fields. */
function onSettingsShortcut(open: () => void) {
  const mac = onMac()
  const onKey = (event: KeyboardEvent) => {
    if (!isSettingsChord(event, mac)) return
    event.preventDefault()
    open()
  }
  window.addEventListener('keydown', onKey)
  return () => window.removeEventListener('keydown', onKey)
}

/** Mounted once by the page: ⌘, and the window wherever one is asked for. */
export function AgentSettingsHost({
  load = fetchSettings,
  save = postSettings,
  tree = [],
  project = null,
  projects = [],
  modules = [],
  trackers = null,
  kehikot = [],
  kehikko = null,
  onRename = async () => ({ ok: false, why: 'Kehikot cannot rename a kehikko here.' }),
  kehikkoApi,
}: {
  tree?: readonly SpaceNode[]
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
  const current = useContext(AgentSpace)
  const [pinned, pin] = useState<{ project: number; layout: number; space: string } | null>(null)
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
  const [proposal, setProposal] = useState<string>()
  const [target, setTarget] = useState<string | null>(null)

  useEffect(() => {
    const show = (at: SettingsSection | null, fallback: HostScope, kehikkoId: number | null, to: string | null, projectId: number | null = null, agent?: string, space = current) => {
      const into = at ? SECTION_SCOPE[at] : fallback
      if (into === 'space') {
        const layout = kehikkoId ?? kehikko?.id
        if (!layout || !project || (projectId !== null && projectId !== project.id)) return
        pin({ project: project.id, layout, space })
      }
      setProposal(agent)
      setScope(into)
      if (at) setPages((was) => ({ ...was, [into]: at }))
      setNamed(kehikkoId)
      setNamedProject(projectId)
      setTarget(to)
      setOpen(true)
    }
    return listenForSettings(show, () => {
      setOpen(false)
      setTarget(null)
    })
  }, [current, kehikko?.id, project?.id])

  const layout = (named !== null ? kehikot.find((one) => one.id === named) : null) ?? kehikko
  const shownKehikko = scope === 'space' ? settingsLayout(pinned, project?.id, kehikot, tree) : layout
  /* Another project's window has its Project page only: the Trackers page reads the open project's trackers. */
  const shownProject = (namedProject !== null ? projects.find((one) => one.id === namedProject) : null) ?? project
  const withFooter = useMemo(() => shownProject && ({
    ...shownProject, footerItems: kehikot.filter(item => item.project === shownProject.id),
  }), [shownProject, kehikot])
  const shownTrackers = shownProject?.id === project?.id ? trackers : null

  return (
    <AgentSpace.Provider value={scope === 'space' && pinned ? pinned.space : current}>
      <SettingsDialog
        key={scope === 'space' ? JSON.stringify(pinned) : 'settings'}
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) { setTarget(null); setProposal(undefined) }
        }}
        load={load}
        save={save}
        scope={scope}
        section={pages[scope]}
        onSection={(page) => setPages((was) => ({ ...was, [SECTION_SCOPE[page]]: page }))}
        project={withFooter}
        modules={modules}
        trackers={shownTrackers}
        kehikko={shownKehikko}
        onRename={onRename}
        kehikkoApi={{ ...kehikkoApi, proposal: named === shownKehikko?.id ? proposal : undefined }}
        target={target}
        onTargetShown={() => setTarget(null)}
      />
    </AgentSpace.Provider>
  )
}

function listenForSettings(
  show: (section: SettingsSection | null, scope: HostScope, layout: number | null, target: string | null, project?: number | null, proposal?: string, space?: string) => void,
  close: () => void,
) {
  const off = [
    onSettingsShortcut(() => show(null, 'app', null, null)),
    onOpenSpaceSettings(link => {
      if ('proposal' in link) show('space-agents', 'space', link.layout, 'project-primary', link.project, link.proposal)
      else show('space-agents', 'space', link.layout, null, link.project, undefined, link.path.join('/'))
    }),
    onOpenSettings((at, to) => show(at, 'app', null, to)),
    onOpenProjectSettings((id) => show('project', 'project', null, null, id)),
    onOpenKehikkoSettings((link) => show(link.section === 'agents' ? 'space-agents' : `kehikko-${link.section ?? 'general'}`, 'kehikko', link.kehikko, link.target, null, link.proposal)),
    onOpenKehikkoSkills(() => show('kehikko-skills', 'kehikko', null, null)),
    /* A module's own window opens instead of this one, never over it ("Open <name>'s settings"). */
    onOpenModuleSettings(close),
  ]
  return () => off.forEach((one) => one())
}
