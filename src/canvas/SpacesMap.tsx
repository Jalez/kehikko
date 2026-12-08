import { Activity, Check, ChevronDown, ChevronRight, CircleHelp, Eye, Layers, Lock, Map as MapIcon, Pause, Play, Share2, Workflow, X, type LucideIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SHARES_MEANS, SPACE_STATE_WORDS, STATE_ICONS, type SpaceState } from 'kehikot-module-protocol'

import { Button } from '@/components/ui/button.tsx'
import { fetchMap, onMapChanged, pressLink, type LinkAct } from '@/host/mapClient.ts'
import { switchParent as switchParentSpace } from '@/host/parentsClient.ts'
import type { AgentView } from '@/host/sessionPanel.ts'
import { BOX, dimmedUnder, eachNode, foldFinishedNodes, foldedSaid, layoutSpace, NO_FILTERS, shownUnder, parentSaid, STACKED_SAID, watchedSaid, type MapEdge, type MapFilters, type MapNode, type MapRead } from '@/shared/map.ts'
import { SessionPanel, type MapPanelInputs } from './SessionPanel.tsx'
import { StepPage } from './StepPage.tsx'
import type { fetchStepPage } from '@/host/stepRecord.ts'
import { IconButton } from './IconButton.tsx'

/**
 * The Spaces Map (protocol 2.121.0): the project's spaces over the canvas, read-only. Opened by the bar's Map button,
 * by M, or by a space's map icon in the space picker; Esc closes it. Every top-level space starts FOLDED — one line,
 * its counts and one dot per sub-space — and a press unfolds it: its sub-spaces as boxes, the steps of its plans that
 * have no space yet as ghosts ("not started, no folder yet"), and its edges drawn as lines between the boxes, blocks
 * and shares, each labelled; the same edges are listed in words for a screen reader.
 * A plan's order is drawn from the plan; an agent's link carries a mark with Take back and Keep.
 *
 * A badge is its icon alone (`STATE_ICONS`); its word is its tooltip and its spoken name, never colour alone. The
 * data is the host's (`GET /host/map`), worked out on each read; nothing here is kept but what is folded and
 * filtered while it is open.
 */

/** The Lucide icon of each state's name (`STATE_ICONS`). */
const ICONS: Record<string, LucideIcon> = { 'circle-help': CircleHelp, check: Check, activity: Activity, lock: Lock, play: Play, pause: Pause }

/** The colour that goes WITH a state's icon and word, never instead of them. */
const TONE: Record<SpaceState, string> = {
  you: 'text-amber-600 dark:text-amber-400',
  working: 'text-blue-600 dark:text-blue-400',
  blocked: 'text-red-600 dark:text-red-400',
  ready: 'text-primary',
  idle: 'text-muted-foreground',
  done: 'text-green-700 dark:text-green-400',
}

/** A parent space's eye on a node with open watches: the icon, its words the tooltip and spoken name. */
function WatchedEye({ n }: { n: number | undefined }) {
  if (!n) return null
  const said = watchedSaid(n)
  return (
    <span role="img" aria-label={said} title={said} data-map-watched={n} className="text-muted-foreground inline-flex shrink-0">
      <Eye aria-hidden className="size-3" />
    </span>
  )
}

/**
 * A parent space's switch, with the space (protocol 2.128.0): whether its conversation runs its sub-spaces, its words
 * the tooltip and spoken name; pressed, the person switches it. In a box it is drawn only when not running them.
 */
function ParentSwitch({ node, onSwitch, quiet = false }: { node: MapNode; onSwitch: ((node: MapNode, off: boolean) => void) | null; quiet?: boolean }) {
  if (!node.parent || (quiet && node.parent === 'on')) return null
  const said = parentSaid(node.parent, node.name)
  const icon = <Workflow aria-hidden className={`size-3 ${node.parent === 'on' ? '' : 'opacity-50'}`} />
  if (!onSwitch) {
    return (
      <span role="img" aria-label={said.title} title={said.title} data-map-parent={node.parent} className="text-muted-foreground inline-flex shrink-0">
        {icon}
      </span>
    )
  }
  return (
    <button
      type="button"
      title={said.title}
      aria-label={`${said.label}. ${said.title}`}
      aria-pressed={node.parent === 'on'}
      data-map-parent={node.parent}
      data-map-parent-switch={node.key}
      className="text-muted-foreground hover:text-foreground inline-flex shrink-0 items-center gap-0.5 rounded px-0.5 text-[10px]"
      onClick={(event) => {
        event.stopPropagation()
        onSwitch(node, node.parent === 'on')
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {icon}
      {quiet ? null : <span className="max-[640px]:sr-only">{said.label}</span>}
    </button>
  )
}

/** One state as a badge: the icon alone, its word the tooltip and the spoken name. */
export function StateBadge({ state }: { state: SpaceState }) {
  const Icon = ICONS[STATE_ICONS[state]] ?? Pause
  const word = SPACE_STATE_WORDS[state]
  return (
    <span role="img" aria-label={word} title={word} data-state-badge={state} className={`inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-current ${TONE[state]}`}>
      <Icon aria-hidden className="size-2.5" />
    </span>
  )
}

export interface SpacesMapProps {
  project: { id: number; name: string }
  /** The spaces it was opened for (each a path); their top-level spaces start unfolded. Null: every space, all folded. */
  only: readonly (readonly string[])[] | null
  onClose(): void
  /** Reads the map; injectable for a test. */
  read?: (project: number, unfold: readonly string[]) => Promise<MapRead | null>
  /** The person's press on an agent's link; injectable for a test. */
  press?: typeof pressLink
  /** What the side panel draws a node's sessions from; absent, a node is not opened in a panel. */
  panel?: (MapPanelInputs & { views: ReadonlyMap<string, AgentView> }) | null
  /** A node opened in the panel as the map opens, and the session Go to it named there (`threadOf`). */
  focus?: { path: readonly string[]; thread: string | null } | null
  /** Reads a step's own page; injectable for a test. */
  stepRead?: typeof fetchStepPage
  /** The person's switch of a parent space's running of its sub-spaces; injectable for a test. */
  switchParent?: typeof switchParentSpace
}

/** The node open in the side panel. */
interface Picked {
  path: readonly string[]
  name: string
  thread: string | null
  /** A plan's step: its own page opens in the panel (protocol 2.124.0), its sessions under it when it has a space. */
  step?: { module: string; id: string }
  ghost?: boolean
}

export function SpacesMap({ project, only, onClose, read = fetchMap, press = pressLink, panel = null, focus = null, stepRead, switchParent = switchParentSpace }: SpacesMapProps) {
  const tops = useMemo(() => [...new Set((only ?? []).map((path) => path[0]).filter((id): id is string => typeof id === 'string'))], [only])
  const [scoped, setScoped] = useState(tops.length > 0)
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set(tops))
  const [filters, setFilters] = useState<MapFilters>(NO_FILTERS)
  const [map, setMap] = useState<MapRead | null>(null)
  const [trouble, setTrouble] = useState('')
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const asked = useRef(0)
  const [picked, setPicked] = useState<Picked | null>(() => (focus && panel ? { path: [...focus.path], name: focus.path.at(-1) ?? '', thread: focus.thread } : null))
  const pick = panel ? (node: MapNode) => setPicked((was) => (was && was.path.join('/') === node.path.join('/') ? null : pickedOf(node))) : null

  const load = useCallback(async () => {
    const mine = ++asked.current
    const got = await read(project.id, [...unfolded])
    if (mine !== asked.current) return
    if (got) {
      setMap(got)
      setTrouble('')
    } else setTrouble('The map could not be read just now.')
  }, [read, project.id, unfolded])

  useEffect(() => void load(), [load])
  useEffect(() => onMapChanged((changed) => changed === project.id && void load()), [project.id, load])
  useEffect(() => closeRef.current?.focus(), [])

  const fold = (id: string, open: boolean) =>
    setUnfolded((was) => {
      const next = new Set(was)
      if (open) next.add(id)
      else next.delete(id)
      return next
    })

  /* Finished spaces fold under one "Finished" line at the foot, as in the space picker; opened, they are listed by name. */
  const folded = useMemo(() => foldFinishedNodes(map?.nodes ?? [], new Set(map?.finished ?? [])), [map])
  const [finishedOpen, setFinishedOpen] = useState(false)
  const shown = folded.open.filter((node) => !scoped || tops.includes(node.path[0]!))
  const names = new Map(eachNode(map?.nodes ?? []).map((node) => [node.key, node.name]))
  const title = scoped ? `${project.name}: ${shown.map((one) => one.name).join(', ') || 'the spaces picked'}` : `${project.name}: all spaces`
  const allOpen = shown.length > 0 && shown.every((node) => unfolded.has(node.path[0]!))

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-center bg-black/30 p-2 sm:p-6" data-spaces-map-scrim onClick={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="spaces-map-title"
        data-spaces-map
        className="bg-background flex min-h-0 w-full max-w-6xl flex-col overflow-hidden rounded-lg border shadow-lg"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }}
      >
        <header className="flex flex-wrap items-center gap-1.5 border-b px-3 py-2">
          <MapIcon aria-hidden className="text-muted-foreground size-4" />
          <h2 id="spaces-map-title" className="mr-2 min-w-0 truncate text-sm font-medium">
            {title}
          </h2>
          <ScopeButton scoped={scoped} any={shown.length > 0} allOpen={allOpen} onShowAll={() => setScoped(false)} onUnfold={() => setUnfolded(allOpen ? new Set() : new Set(shown.map((node) => node.path[0]!)))} />
          <span className="flex-1" />
          <FilterButtons filters={filters} onFilters={setFilters} />
          <Button ref={closeRef} variant="ghost" size="sm" className="h-6 text-xs" data-map-close onClick={onClose}>
            <X aria-hidden className="size-3" /> Close (Esc)
          </Button>
        </header>
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        <div className="min-h-0 flex-1 overflow-auto p-3" data-map-body>
          {map === null ? (
            <p className="text-muted-foreground text-xs">{trouble || 'Reading the map…'}</p>
          ) : (
            <>
              {!map.links.ok ? (
                <p role="alert" className="text-destructive mb-2 text-xs" data-map-links-off>
                  {map.links.why}
                </p>
              ) : null}
              {trouble ? <p className="text-destructive mb-2 text-xs">{trouble}</p> : null}
              {shown.length === 0 ? <p className="text-muted-foreground text-xs">No spaces yet.</p> : null}
              {shown.map((node) => (
                <TopSpace
                  key={node.key}
                  node={node}
                  open={unfolded.has(node.path[0]!)}
                  onFold={(open) => fold(node.path[0]!, open)}
                  filters={filters}
                  edges={map.edges}
                  names={names}
                  picked={picked?.path.join('/') ?? null}
                  onPick={pick}
                  onPress={async (key, act) => {
                    const done = await press(project.id, key, act)
                    if (!done.ok) setTrouble(done.why)
                    else void load()
                  }}
                  onSwitch={async (one, off) => {
                    const done = await switchParent(project.id, one.path, off)
                    if (!done.ok) setTrouble(done.why)
                    else void load()
                  }}
                />
              ))}
              <FinishedLine nodes={folded.finished} open={finishedOpen} onOpen={setFinishedOpen} />
              <p className="text-muted-foreground mt-3 text-[11px]" data-map-legend>
                Blocks: the later space waits until the earlier is done. Shares: {SHARES_MEANS} Sibling sub-spaces share without a line.
              </p>
            </>
          )}
        </div>
        {picked && panel ? <MapSide project={project.id} picked={picked} name={names.get(picked.path.join('/')) ?? picked.name} panel={panel} stepRead={stepRead} /> : null}
        </div>
      </section>
    </div>
  )
}

/** Show all spaces while scoped to the ones picked; otherwise fold or unfold every top-level space. */
function ScopeButton({ scoped, any, allOpen, onShowAll, onUnfold }: { scoped: boolean; any: boolean; allOpen: boolean; onShowAll(): void; onUnfold(): void }) {
  if (scoped)
    return (
      <Button variant="outline" size="sm" className="h-6 text-xs" data-map-show-all onClick={onShowAll}>
        Show all spaces
      </Button>
    )
  if (!any) return null
  return (
    <Button variant="outline" size="sm" className="h-6 text-xs" data-map-unfold-all onClick={onUnfold}>
      {allOpen ? 'Fold all' : 'Unfold all'}
    </Button>
  )
}

/** The map's three filters, each a pressed or unpressed button. */
function FilterButtons({ filters, onFilters }: { filters: MapFilters; onFilters(change: (was: MapFilters) => MapFilters): void }) {
  return (
    <>
      {(
        [
          ['needsMe', 'Needs me'],
          ['blocked', 'Blocked'],
          ['hideDone', 'Hide done'],
        ] as const
      ).map(([key, label]) => (
        <Button
          key={key}
          variant={filters[key] ? 'default' : 'outline'}
          size="sm"
          className="h-6 text-xs"
          aria-pressed={filters[key]}
          data-map-filter={key}
          onClick={() => onFilters((was) => ({ ...was, [key]: !was[key] }))}
        >
          {label}
        </Button>
      ))}
    </>
  )
}

/** The one kehikko a space uses, by name, quietly beside it: the Spaces Map is the only map. Nothing when none is known. */
function KehikkoName({ node }: { node: Pick<MapNode, 'kehikko' | 'name'> }) {
  if (!node.kehikko) return null
  return (
    <span className="text-muted-foreground max-w-[45%] min-w-0 shrink truncate text-[10px]" title={`${node.name} uses the kehikko ${node.kehikko}`} data-map-kehikko={node.kehikko}>
      <span className="sr-only">kehikko </span>
      {node.kehikko}
    </span>
  )
}

/** The one "Finished (n)" line: folded until pressed, then each finished space by name. Nothing when none is finished. */
function FinishedLine({ nodes, open, onOpen }: { nodes: readonly MapNode[]; open: boolean; onOpen(open: boolean): void }) {
  if (!nodes.length) return null
  return (
    <div className="mt-2" data-map-finished>
      <button type="button" aria-expanded={open} className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-xs" onClick={() => onOpen(!open)}>
        {open ? <ChevronDown aria-hidden className="size-3" /> : <ChevronRight aria-hidden className="size-3" />} Finished ({nodes.length})
      </button>
      {open ? (
        <ul className="text-muted-foreground mt-1 space-y-0.5 pl-4 text-xs">
          {nodes.map((node) => (
            <li key={node.key} data-map-finished-row={node.key}>
              {node.name}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

/** A node as the side panel opens it: a plan's step carries its step, and whether it has a space yet. */
function pickedOf(node: MapNode): Picked {
  return { path: node.path, name: node.name, thread: null, ...(node.step ? { step: node.step } : {}), ...(node.ghost ? { ghost: true } : {}) }
}

/**
 * The side panel for the node picked: its sessions; for a plan's step, the step's own page (protocol 2.124.0) first,
 * open, and its sessions under it when it has a space.
 */
function MapSide({ project, picked, name, panel, stepRead }: { project: number; picked: Picked; name: string; panel: NonNullable<SpacesMapProps['panel']>; stepRead?: typeof fetchStepPage }) {
  const sessions = (
    <SessionPanel key={`${picked.path.join('/')}|${picked.thread ?? ''}`} project={project} path={picked.path} name={name} focus={picked.thread} {...panel} />
  )
  if (!picked.step) return sessions
  return (
    <div className="flex min-h-0 w-full flex-col border-l sm:w-[380px]" data-map-step-panel={picked.path.join('/')}>
      <div className={picked.ghost ? 'flex min-h-0 flex-1 flex-col' : 'flex max-h-[50%] min-h-0 flex-col border-b'}>
        <StepPage
          key={`${picked.path[0]}/${picked.step.module}/${picked.step.id}`}
          project={project}
          step={{ epic: picked.path[0]!, module: picked.step.module, id: picked.step.id }}
          registry={panel.registry}
          theme={panel.theme}
          context={panel.context}
          canvas={panel.canvas}
          {...(stepRead ? { read: stepRead } : {})}
        />
      </div>
      {picked.ghost ? null : sessions}
    </div>
  )
}

/** One top-level space: one line folded, its sub-spaces and edges unfolded. */
function TopSpace({
  node,
  open,
  onFold,
  filters,
  edges,
  names,
  picked,
  onPick,
  onPress,
  onSwitch = null,
}: {
  node: MapNode
  open: boolean
  onFold(open: boolean): void
  filters: MapFilters
  edges: readonly MapEdge[]
  names: ReadonlyMap<string, string>
  picked: string | null
  onPick: ((node: MapNode) => void) | null
  onPress(key: string, act: LinkAct): void
  onSwitch?: ((node: MapNode, off: boolean) => void) | null
}) {
  const folded = foldedSaid(node)
  const state = node.children.length ? folded.state : node.state
  const inside = new Set(eachNode([node]).map((one) => one.key))
  const own = edges.filter((edge) => inside.has(edge.from) || inside.has(edge.to))
  return (
    <section className="mb-3 rounded-lg border" data-map-space={node.key} data-map-folded={open ? undefined : true}>
      <div className="flex flex-wrap items-center gap-2 px-2 py-1.5">
        <IconButton
          look="bare"
          aria-expanded={open}
          label={`${open ? 'Fold' : 'Unfold'} ${node.name}`}
          data-map-fold={node.key}
          className="text-muted-foreground hover:text-foreground"
          onClick={() => onFold(!open)}
        >
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </IconButton>
        <StateBadge state={state} />
        <h3 className="text-sm font-medium">{node.name}</h3>
        <KehikkoName node={node} />
        <ParentSwitch node={node} onSwitch={onSwitch} />
        <WatchedEye n={node.watched} />
        <span className="text-muted-foreground text-xs" data-map-counts>
          {folded.line}
        </span>
        {onPick ? (
          <Button variant={picked === node.key ? 'default' : 'ghost'} size="sm" className="h-5 px-1.5 text-[11px]" aria-pressed={picked === node.key} data-map-pick={node.key} onClick={() => onPick(node)}>
            Sessions
          </Button>
        ) : null}
        {open ? null : (
          <span aria-hidden className="flex gap-0.5" data-map-dots>
            {node.children.map((child) => (
              <span key={child.key} title={`${child.name}: ${SPACE_STATE_WORDS[child.state]}`} className={`size-1.5 rounded-full bg-current ${TONE[child.state]}`} />
            ))}
          </span>
        )}
      </div>
      {open ? (
        <div className="overflow-x-auto border-t">
          <Drawn nodes={node.children.filter((child) => shownUnder(filters, child))} edges={own} filters={filters} picked={picked} onPick={onPick} onPress={onPress} onSwitch={onSwitch} />
          {node.children.length === 0 ? <p className="text-muted-foreground px-2 py-2 text-xs">No sub-spaces and no plan steps.</p> : null}
          {/* The same edges in words, for a screen reader: the lines above are what the eye reads. */}
          {own.length ? (
            <ul className="sr-only" aria-label={`edges of ${node.name}`} data-map-edges>
              {own.map((edge) => (
                <EdgeRow key={edge.key} edge={edge} names={names} onPress={onPress} />
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

/** Who an edge is, in words: the label's tooltip and spoken name. */
function whoseOf(edge: MapEdge): string {
  if (edge.source === 'plan') return `from the plan (${edge.plan})`
  return edge.by ? `an agent’s: ${edge.by.name}${edge.mark?.why ? ` — “${edge.mark.why}”` : ''}` : 'yours'
}

/**
 * An unfolded space drawn: its sub-spaces as boxes laid out in layers by what blocks what (`layoutSpace`), and every
 * edge between two of them as a line in an SVG layer UNDER the boxes that never catches a press — blocks a solid red
 * arrow, shares dashed with a dot at both ends, the plan's order drawn as blocks — each with its label on the line.
 * An agent's line's label is a button: pressed, it offers Take back and Keep.
 */
function Drawn({
  nodes,
  edges,
  filters,
  picked,
  onPick,
  onPress,
  onSwitch = null,
}: {
  nodes: readonly MapNode[]
  edges: readonly MapEdge[]
  filters: MapFilters
  picked: string | null
  onSwitch?: ((node: MapNode, off: boolean) => void) | null
  onPick: ((node: MapNode) => void) | null
  onPress(key: string, act: LinkAct): void
}) {
  const layout = useMemo(() => layoutSpace(nodes, edges), [nodes, edges])
  const [asked, setAsked] = useState<string | null>(null)
  if (nodes.length === 0) return null
  return (
    <div className="relative" style={{ width: layout.width, height: layout.height }} data-map-drawn>
      <svg aria-hidden className="pointer-events-none absolute inset-0 z-0 overflow-visible" width={layout.width} height={layout.height} data-map-lines>
        <defs>
          <marker id="map-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0 0L10 5L0 10z" className="fill-red-600 dark:fill-red-400" />
          </marker>
          <marker id="map-dot" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6">
            <circle cx="5" cy="5" r="4" className="fill-muted-foreground" />
          </marker>
        </defs>
        {layout.lines.map(({ edge, d }) =>
          edge.kind === 'blocks' ? (
            <path key={edge.key} d={d} fill="none" strokeWidth={2} markerEnd="url(#map-arrow)" className="stroke-red-600 dark:stroke-red-400" data-map-line={edge.key} data-map-line-kind="blocks" data-map-line-source={edge.source} />
          ) : (
            <path key={edge.key} d={d} fill="none" strokeWidth={1.4} strokeDasharray="5 5" markerStart="url(#map-dot)" markerEnd="url(#map-dot)" className="stroke-muted-foreground" data-map-line={edge.key} data-map-line-kind="shares" data-map-line-source={edge.source} />
          ),
        )}
      </svg>
      {nodes.map((child) => {
        const at = layout.boxes.get(child.key)!
        return <SpaceBox key={child.key} node={child} dim={dimmedUnder(filters, child)} filters={filters} at={at} picked={picked === child.key} onPick={onPick} onSwitch={onSwitch} />
      })}
      {layout.lines.map(({ edge, mid }) => {
        const agent = edge.source === 'link' && Boolean(edge.by)
        return (
          <span key={edge.key} className="absolute z-20 flex -translate-x-1/2 -translate-y-1/2 items-center gap-0.5" style={{ left: mid.x, top: mid.y }} data-map-label={edge.key}>
            {edge.stacked ? (
              <span role="img" aria-label={STACKED_SAID} title={STACKED_SAID} data-map-stacked={edge.key} className="bg-background text-muted-foreground inline-flex rounded border p-0.5">
                <Layers aria-hidden className="size-2.5" />
              </span>
            ) : null}
            {agent ? (
              <button type="button" title={whoseOf(edge)} aria-label={`${edge.kind}, ${whoseOf(edge)}`} aria-expanded={asked === edge.key} className="bg-background text-muted-foreground hover:text-foreground rounded border px-1 font-mono text-[10px]" onClick={() => setAsked(asked === edge.key ? null : edge.key)}>
                {edge.kind} · agent
              </button>
            ) : (
              <span title={whoseOf(edge)} className="bg-background text-muted-foreground rounded px-1 font-mono text-[10px]">
                {edge.kind}
              </span>
            )}
            {agent && asked === edge.key ? (
              <span className="bg-background absolute top-full left-1/2 mt-1 flex -translate-x-1/2 gap-1 rounded border p-1 shadow-sm" data-map-label-menu>
                <Button variant="outline" size="sm" className="h-5 px-1.5 text-[11px]" data-map-take-back onClick={() => onPress(edge.key, 'take-back')}>
                  Take back
                </Button>
                <Button variant="ghost" size="sm" className="h-5 px-1.5 text-[11px]" data-map-keep onClick={() => onPress(edge.key, 'keep')}>
                  Keep
                </Button>
              </span>
            ) : null}
          </span>
        )
      })}
    </div>
  )
}

/** A sub-space as a box: its badge, name and why; a ghost dashed; the spaces under it as small chips. */
function SpaceBox({
  node,
  dim,
  filters,
  at,
  picked = false,
  onPick = null,
  onSwitch = null,
}: {
  node: MapNode
  dim: boolean
  filters: MapFilters
  at: { x: number; y: number }
  picked?: boolean
  onPick?: ((node: MapNode) => void) | null
  onSwitch?: ((node: MapNode, off: boolean) => void) | null
}) {
  /* A space's box opens its sessions in the side panel: pressed, or Enter or Space on it. A ghost has no sessions. */
  const pickable = onPick && (!node.ghost || Boolean(node.step))
  return (
    <div
      style={{ left: at.x, top: at.y, width: BOX.width, height: BOX.height }}
      className={`bg-background absolute z-10 flex flex-col gap-1 overflow-hidden rounded-md border px-2 py-1.5 ${node.ghost ? 'border-dashed' : ''} ${dim ? 'opacity-40' : ''} ${pickable ? 'hover:border-primary cursor-pointer' : ''} ${picked ? 'ring-primary ring-2' : ''}`}
      role={pickable ? 'button' : undefined}
      tabIndex={pickable ? 0 : undefined}
      aria-pressed={pickable ? picked : undefined}
      data-map-picked={picked || undefined}
      onClick={pickable ? () => onPick(node) : undefined}
      onKeyDown={
        pickable
          ? (event) => {
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              onPick(node)
            }
          : undefined
      }
      data-map-node={node.key}
      data-map-ghost={node.ghost ? true : undefined}
      data-map-dim={dim || undefined}
      aria-label={`${node.name}, ${SPACE_STATE_WORDS[node.state]}${node.ghost ? ', not started, no folder yet' : ''}`}
    >
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-xs font-medium">{node.name}</span>
        <KehikkoName node={node} />
        <ParentSwitch node={node} onSwitch={onSwitch} quiet />
        <WatchedEye n={node.watched} />
        <StateBadge state={node.state} />
      </div>
      <p className="text-muted-foreground text-[11px] leading-snug">{node.why}</p>
      {node.children.length ? (
        <div className="flex flex-wrap gap-1 border-t border-dashed pt-1">
          {node.children.filter((child) => shownUnder(filters, child)).map((child) => (
            <span key={child.key} className="text-muted-foreground inline-flex items-center gap-1 rounded border px-1 text-[10px]" data-map-node={child.key}>
              <StateBadge state={child.state} />
              {child.name}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** One edge in words: who waits for whom, or who shares with whom, and whose it is; an agent's with Take back and Keep. */
function EdgeRow({ edge, names, onPress }: { edge: MapEdge; names: ReadonlyMap<string, string>; onPress(key: string, act: LinkAct): void }) {
  const from = names.get(edge.from) ?? edge.from
  const to = names.get(edge.to) ?? edge.to
  const whose = edge.source === 'plan' ? `from the plan (${edge.plan})` : edge.by ? `an agent’s: ${edge.by.name}` : 'yours'
  return (
    <li className="flex flex-wrap items-center gap-1.5 text-xs" data-map-edge={edge.key} data-map-edge-kind={edge.kind} data-map-edge-source={edge.source}>
      {edge.kind === 'blocks' ? (
        <Lock aria-hidden className="size-3 text-red-600 dark:text-red-400" />
      ) : (
        <Share2 aria-hidden className="text-muted-foreground size-3" />
      )}
      <span>{edge.kind === 'blocks' ? `${to} waits for ${from}` : `${from} shares with ${to}`}</span>
      <span className="text-muted-foreground">· {whose}</span>
      {edge.stacked ? <span className="text-muted-foreground" data-map-edge-stacked>· {STACKED_SAID}</span> : null}
      {edge.mark?.why ? <span className="text-muted-foreground">· “{edge.mark.why}”</span> : null}
      {edge.source === 'link' && edge.kind === 'blocks' ? (
        <Button variant="ghost" size="sm" className="h-5 px-1.5 text-[11px]" data-map-stack={edge.stacked ? 'off' : 'on'} onClick={() => onPress(edge.key, edge.stacked ? 'unstack' : 'stack')}>
          {edge.stacked ? 'Wait for the merge' : 'Start on its unmerged branch'}
        </Button>
      ) : null}
      {edge.source === 'link' && edge.by ? (
        <span className="flex gap-1" data-map-mark>
          <Button variant="outline" size="sm" className="h-5 px-1.5 text-[11px]" data-map-take-back onClick={() => onPress(edge.key, 'take-back')}>
            Take back
          </Button>
          <Button variant="ghost" size="sm" className="h-5 px-1.5 text-[11px]" data-map-keep onClick={() => onPress(edge.key, 'keep')}>
            Keep
          </Button>
        </span>
      ) : null}
    </li>
  )
}
