import '@/index.css'

import { useState } from 'react'
import { createRoot } from 'react-dom/client'

import { ContainerBody } from '@/canvas/ContainerBody.tsx'
import { setRegisteredIcons } from '@/canvas/ModuleIcon.tsx'
import { StandingBox, StandingChip } from '@/canvas/Standing.tsx'
import { TooltipProvider } from '@/components/ui/tooltip.tsx'
import { COVER_MOTIONS, motionOf, type CoverMotionKey } from '@/host/coverMotion.ts'
import { standingOf } from '@/host/coverFit.ts'
import type { Presence } from '@/host/registry.ts'
import type { Showing } from '@/host/standing.ts'

/*
 * A module's cover while its page is on its way, drawn alone for the screenshot workflow
 * (`dev/visual/waiting.shots.mjs`, `.github/workflows/visual.yml`), with the real theme and components:
 *
 *  - `?view=motions&width=380`: one container per motion (`host/coverMotion.ts`), starting.
 *  - `?view=phases&width=280`: one module through every phase the host says.
 *  - `?view=handover`: a container covered; `window.go()` shows the page, and the cover gives way.
 *
 * `&theme=light` for the light theme. Nothing is fetched. The stand-in modules are named by number
 * and given the icon whose hash picks each motion, so the page names no module.
 */

const params = new URLSearchParams(location.search)
const view = params.get('view') ?? 'motions'
const width = Number(params.get('width') ?? 380)
window.fetch = (async () => new Response('{}', { headers: { 'content-type': 'application/json' } })) as typeof fetch

const ICONS = ['lucide:route', 'lucide:list-checks', 'lucide:file-text', 'lucide:square-terminal', 'lucide:activity', 'lucide:git-branch', 'lucide:timer', 'lucide:kanban']

/** A stand-in id and icon for each motion: the first numbered id whose hash picks it. */
function standIns(): Map<CoverMotionKey, { id: string; icon: string }> {
  const found = new Map<CoverMotionKey, { id: string; icon: string }>()
  for (let at = 1; found.size < COVER_MOTIONS.length && at < 500; at += 1) {
    const icon = ICONS[at % ICONS.length]!
    const id = `stand.module${at}`
    const { motion } = motionOf(id, icon)
    if (!found.has(motion)) found.set(motion, { id, icon })
  }
  return found
}
const stands = standIns()
setRegisteredIcons([...stands.values()])

const presenceOf = (id: string): Pick<Presence, 'id' | 'at' | 'protocols'> => ({ id, at: 'http://127.0.0.1:4196', protocols: [] }) as never

function Cover({ id, name, showing, height = 240 }: { id: string; name: string; showing: Extract<Showing, { kind: 'cover' }>; height?: number }) {
  const standing = standingOf(showing, null, 'http://127.0.0.1:4196', undefined, name)
  return (
    <div className="bg-card @container/container flex flex-col overflow-hidden rounded-lg border" style={{ width, height }} data-shot-cell>
      <header className="flex h-8 shrink-0 items-center gap-2 border-b px-2.5 text-xs">
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {height <= 40 ? <StandingChip standing={standing} said={null} running={false} module={id} name={name} /> : null}
      </header>
      {height > 40 ? (
        <div className="relative min-h-0 flex-1">
          <StandingBox showing={showing} notice={null} standing={standing} presence={presenceOf(id)} name={name} onStarted={() => {}} />
        </div>
      ) : null}
    </div>
  )
}

const PHASES: [string, Extract<Showing, { kind: 'cover' }>][] = [
  ['starting', { kind: 'cover', state: 'starting' }],
  ['installing', { kind: 'cover', state: 'installing' }],
  ['updating', { kind: 'cover', state: 'updating' }],
  ['restarting', { kind: 'cover', state: 'restarting' }],
  ['connecting', { kind: 'cover', state: 'loading', connecting: true }],
  ['own-words', { kind: 'cover', state: 'loading', label: 'Loading the plan…' }],
  ['loading', { kind: 'cover', state: 'loading' }],
]

function Motions() {
  return (
    <div className="flex flex-wrap gap-3">
      {[...stands].map(([motion, one], at) => (
        <div key={motion} data-shot={`motion-${motion}`}>
          <Cover id={one.id} name={`Module ${at + 1} · ${motion}`} showing={{ kind: 'cover', state: 'starting' }} />
        </div>
      ))}
      {/* Short and folded: the line and the header's chip. */}
      <div data-shot="line"><Cover id={stands.get('hop')!.id} name="Module · line" showing={{ kind: 'cover', state: 'starting' }} height={100} /></div>
      <div data-shot="folded"><Cover id={stands.get('hop')!.id} name="Module · folded" showing={{ kind: 'cover', state: 'starting' }} height={34} /></div>
    </div>
  )
}

function Phases() {
  const one = stands.get('sweep')!
  return (
    <div className="flex flex-wrap gap-3">
      {PHASES.map(([key, showing]) => (
        <div key={key} data-shot={`phase-${key}`}>
          <Cover id={one.id} name="Module" showing={showing} />
        </div>
      ))}
    </div>
  )
}

/** The real container body: covered, then the page, which the cover gives way to. */
function Handover() {
  const [page, setPage] = useState(false)
  ;(window as { go?: () => void }).go = () => setPage(true)
  const one = stands.get('orbit')!
  const showing: Showing = page ? { kind: 'page' } : { kind: 'cover', state: 'loading', connecting: true }
  const standing = showing.kind === 'cover' ? standingOf(showing, null, 'http://127.0.0.1:4196', undefined, 'Module') : null
  const none = () => {}
  return (
    <div className="bg-card relative flex flex-col overflow-hidden rounded-lg border" style={{ width: 380, height: 280 }} data-shot="handover">
      <header className="flex h-8 shrink-0 items-center border-b px-2.5 text-xs">Module</header>
      {/* The page: beneath the body, as the frames layer is beneath the containers. Drawn the moment it is shown. */}
      <div className="absolute inset-x-0 top-8 bottom-0 flex flex-col gap-2.5 p-3.5" style={{ opacity: page ? 1 : 0 }} data-shot-page-drawn={page ? 'true' : undefined}>
        <div className="bg-muted-foreground/50 h-2.5 w-3/5 rounded" />
        <div className="bg-muted h-2 w-5/6 rounded" />
        <div className="bg-muted h-2 w-4/5 rounded" />
        <div className="bg-muted h-16 rounded-md" />
      </div>
      <ContainerBody
        presence={{ id: one.id, at: 'http://127.0.0.1:4196', protocols: [] } as never}
        showing={showing}
        name="Module"
        body={none as never}
        loading={null}
        fault={null}
        collapsed={false}
        tiled={false}
        fold={0}
        revealed={false}
        source={{ get: () => [], subscribe: () => none }}
        footed={false}
        ownTile={false}
        standing={standing}
        notice={null}
        can={{ ok: true }}
        oneEpic={false}
        activity={null}
        find={null}
        width={380}
        onFooterPress={none as never}
        onStarted={none}
      />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <TooltipProvider>
    <div className="bg-background text-foreground min-h-screen w-full min-w-0 p-3" data-shot-page>
      {view === 'phases' ? <Phases /> : view === 'handover' ? <Handover /> : <Motions />}
    </div>
  </TooltipProvider>,
)
