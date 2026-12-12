import '@/index.css'

import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { SpaceNode } from 'kehikot-module-protocol'

import { Bar } from '@/canvas/Bar.tsx'
import { DuplicateKehikko } from '@/canvas/DuplicateKehikko.tsx'
import { KehikkoFooter } from '@/canvas/KehikkoReel.tsx'
import { noteVisit } from '@/host/pickerStore.ts'
import { spaceHere } from '@/shared/spaces.ts'

/*
 * The window's bar with its navigation — Back, Forward, "Reload this kehikko" and the breadcrumbs — drawn alone
 * for the screenshot workflow (`dev/visual/header-nav.shots.mjs`, `.github/workflows/visual.yml`): the real `Bar`,
 * the real theme and the real menus. `?state=deep` stands three spaces down (Project › Root › SUPPORT › Tool requests ›
 * Drafting), `one` in SUPPORT, `root` at the root (Project › Root); `&theme=light` for the light theme. Back has somewhere to go, Forward
 * does not. The tracker control reads a GitLab source five minutes ago (`&forge=github` or `mixed` for the
 * others). Nothing is fetched: every press answers nothing.
 */

const params = new URLSearchParams(location.search)
const state = params.get('state') ?? 'deep'
const forge = params.get('forge') ?? 'gitlab'
const readAt = new Date(Date.now() - 5 * 60_000).toISOString()
const source = (tracker: 'github' | 'gitlab', repo: string) => ({ tracker, host: tracker === 'github' ? 'github.com' : 'gitlab.com', repo, default: true, listed: true, at: readAt, error: null })
const tracker = {
  at: readAt,
  fullAt: readAt,
  refreshing: false,
  sources: forge === 'mixed' ? [source('github', 'acme/app'), source('gitlab', 'acme/site')] : [source(forge === 'github' ? 'github' : 'gitlab', 'acme/app')],
}
const nothing = () => {}
const leaf = (id: string, name: string, children: SpaceNode[] = []): SpaceNode => ({ id, name, children })
const TREE = [
  leaf('support', 'SUPPORT', [leaf('tools', 'Tool requests', [leaf('drafting', 'Drafting'), leaf('review', 'Review')]), leaf('bugs', 'Bugs')]),
  leaf('sales', 'Sales'),
  leaf('research', 'Research'),
]
const project = { id: 1, name: 'Project', path: '/work/project', epics: true, git: true, shared: false }
const projects = [project, { ...project, id: 2, name: 'Thesis', path: '/work/thesis' }]
const canvas = { id: 1, key: 'drafting', name: 'Drafting board', project: 1, placements: [{ i: 'stand.one' }] }

/* What was touched when, so the space picker's time headings are drawn: Sales half an hour ago, Bugs this morning,
   Tool requests last week, Research never. */
const at = Date.now()
noteVisit({ project: 1, epic: 'sales' }, at - 30 * 60_000)
noteVisit({ project: 1, epic: 'support', space: ['support', 'bugs'] }, at - 3 * 3_600_000)
noteVisit({ project: 1, epic: 'support', space: ['support', 'tools'] }, at - 8 * 86_400_000)

function Harness() {
  const [ids, setIds] = useState(state === 'root' ? [] : state === 'one' ? ['support'] : ['support', 'tools', 'drafting'])
  const here = ids.length ? spaceHere(TREE, { epic: ids[0]!, parts: ids.slice(1, 2), space: { ids, picked: [] } }) : null
  return (
    <div className="bg-background text-foreground flex min-h-screen w-full min-w-0 flex-col">
      <Bar
        registry={{ presences: [] } as never}
        open={canvas as never}
        placed={[]}
        subject={{ epic: ids[0] ?? null, project } as never}
        projects={projects as never}
        project={project as never}
        onProject={nothing}
        onAddProject={nothing}
        onShareProject={nothing}
        onForgetProject={nothing}
        onPlace={nothing}
        onUnplace={nothing}
        onTools={nothing}
        trouble={null}
        onLookAgain={nothing}
        looking={false}
        tracker={tracker as never}
        nav={{ back: nothing, forward: nothing, canBack: true, canForward: false, onReload: nothing, canReload: true }}
        spaces={{ tree: TREE, here, all: false, onPick: (next) => setIds(next), onPickAll: () => setIds([]), onEdit: async () => ({ outcome: 'changed', why: '', path: null }) }}
      />
      {/* The kehikko menu is the footer's now (`KehikkoReel.tsx`), drawn at the window's foot as in the app, so its
          "duplicate this kehikko…" can be pressed and no tooltip of the bar lies over it. */}
      <div className="flex-1" />

      <KehikkoFooter canvases={[canvas] as never} open={canvas as never} onOpen={nothing} onCreate={nothing} onDelete={nothing} />
      {/* The kehikko menu's "duplicate this kehikko…", answered as the host would: a copy named "(copy)". */}
      <DuplicateKehikko
        project={1}
        open={canvas as never}
        onMade={nothing}
        copy={async () => ({ canvas: { ...canvas, id: 2, key: 'drafting-copy', name: 'Drafting board (copy)' } as never, said: '' })}
      />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Harness />)
