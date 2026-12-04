import { Activity, Check, ChevronDown, ChevronRight, CircleHelp, Lock, Map as MapIcon, Pause, Play, Share2, X, type LucideIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { SHARES_MEANS, SPACE_STATE_WORDS, STATE_ICONS, type SpaceState } from 'kehikot-module-protocol'

import { Button } from '@/components/ui/button.tsx'
import { fetchMap, onMapChanged, pressLink } from '@/host/mapClient.ts'
import { dimmedUnder, eachNode, foldedSaid, NO_FILTERS, shownUnder, type MapEdge, type MapFilters, type MapNode, type MapRead } from '@/shared/map.ts'

/**
 * The Spaces Map (protocol 2.121.0): the project's spaces over the canvas, read-only. Opened by the bar's Map button,
 * by M, or by a space's map icon in the space picker; Esc closes it. Every top-level space starts FOLDED — one line,
 * its counts and one dot per sub-space — and a press unfolds it: its sub-spaces as boxes, the steps of its plans that
 * have no space yet as ghosts ("not started, no folder yet"), and its edges, blocks and shares, with whose each is.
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
}

export function SpacesMap({ project, only, onClose, read = fetchMap, press = pressLink }: SpacesMapProps) {
  const tops = useMemo(() => [...new Set((only ?? []).map((path) => path[0]).filter((id): id is string => typeof id === 'string'))], [only])
  const [scoped, setScoped] = useState(tops.length > 0)
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(() => new Set(tops))
  const [filters, setFilters] = useState<MapFilters>(NO_FILTERS)
  const [map, setMap] = useState<MapRead | null>(null)
  const [trouble, setTrouble] = useState('')
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const asked = useRef(0)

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

  const shown = (map?.nodes ?? []).filter((node) => !scoped || tops.includes(node.path[0]!))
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
          {scoped ? (
            <Button variant="outline" size="sm" className="h-6 text-xs" data-map-show-all onClick={() => setScoped(false)}>
              Show all spaces
            </Button>
          ) : shown.length > 0 ? (
            <Button variant="outline" size="sm" className="h-6 text-xs" data-map-unfold-all onClick={() => setUnfolded(allOpen ? new Set() : new Set(shown.map((node) => node.path[0]!)))}>
              {allOpen ? 'Fold all' : 'Unfold all'}
            </Button>
          ) : null}
          <span className="flex-1" />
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
              onClick={() => setFilters((was) => ({ ...was, [key]: !was[key] }))}
            >
              {label}
            </Button>
          ))}
          <Button ref={closeRef} variant="ghost" size="sm" className="h-6 text-xs" data-map-close onClick={onClose}>
            <X aria-hidden className="size-3" /> Close (Esc)
          </Button>
        </header>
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
                  onPress={async (key, act) => {
                    const done = await press(project.id, key, act)
                    if (!done.ok) setTrouble(done.why)
                    else void load()
                  }}
                />
              ))}
              <p className="text-muted-foreground mt-3 text-[11px]" data-map-legend>
                Blocks: the later space waits until the earlier is done. Shares: {SHARES_MEANS} Sibling sub-spaces share without a line.
              </p>
            </>
          )}
        </div>
      </section>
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
  onPress,
}: {
  node: MapNode
  open: boolean
  onFold(open: boolean): void
  filters: MapFilters
  edges: readonly MapEdge[]
  names: ReadonlyMap<string, string>
  onPress(key: string, act: 'take-back' | 'keep'): void
}) {
  const folded = foldedSaid(node)
  const state = node.children.length ? folded.state : node.state
  const inside = new Set(eachNode([node]).map((one) => one.key))
  const own = edges.filter((edge) => inside.has(edge.from) || inside.has(edge.to))
  return (
    <section className="mb-3 rounded-lg border" data-map-space={node.key} data-map-folded={open ? undefined : true}>
      <div className="flex flex-wrap items-center gap-2 px-2 py-1.5">
        <button
          type="button"
          aria-expanded={open}
          aria-label={`${open ? 'Fold' : 'Unfold'} ${node.name}`}
          data-map-fold={node.key}
          className="text-muted-foreground hover:text-foreground"
          onClick={() => onFold(!open)}
        >
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </button>
        <StateBadge state={state} />
        <h3 className="text-sm font-medium">{node.name}</h3>
        <span className="text-muted-foreground text-xs" data-map-counts>
          {folded.line}
        </span>
        {open ? null : (
          <span aria-hidden className="flex gap-0.5" data-map-dots>
            {node.children.map((child) => (
              <span key={child.key} title={`${child.name}: ${SPACE_STATE_WORDS[child.state]}`} className={`size-1.5 rounded-full bg-current ${TONE[child.state]}`} />
            ))}
          </span>
        )}
      </div>
      {open ? (
        <div className="border-t px-2 py-2">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-2">
            {node.children.filter((child) => shownUnder(filters, child)).map((child) => (
              <SpaceBox key={child.key} node={child} dim={dimmedUnder(filters, child)} filters={filters} />
            ))}
          </div>
          {node.children.length === 0 ? <p className="text-muted-foreground text-xs">No sub-spaces and no plan steps.</p> : null}
          {own.length ? (
            <ul className="mt-2 space-y-1" aria-label={`edges of ${node.name}`} data-map-edges>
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

/** A sub-space as a box: its badge, name and why; a ghost dashed; the spaces under it as small chips. */
function SpaceBox({ node, dim, filters }: { node: MapNode; dim: boolean; filters: MapFilters }) {
  return (
    <div
      className={`flex flex-col gap-1 rounded-md border px-2 py-1.5 ${node.ghost ? 'border-dashed' : ''} ${dim ? 'opacity-40' : ''}`}
      data-map-node={node.key}
      data-map-ghost={node.ghost ? true : undefined}
      data-map-dim={dim || undefined}
      aria-label={`${node.name}, ${SPACE_STATE_WORDS[node.state]}${node.ghost ? ', not started, no folder yet' : ''}`}
    >
      <div className="flex items-center gap-1.5">
        <span className="min-w-0 flex-1 truncate text-xs font-medium">{node.name}</span>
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
function EdgeRow({ edge, names, onPress }: { edge: MapEdge; names: ReadonlyMap<string, string>; onPress(key: string, act: 'take-back' | 'keep'): void }) {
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
      {edge.mark?.why ? <span className="text-muted-foreground">· “{edge.mark.why}”</span> : null}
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
