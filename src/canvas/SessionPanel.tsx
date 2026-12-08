import { ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { ModuleContext } from 'kehikot-module-protocol'

import { Button } from '@/components/ui/button.tsx'
import type { CanvasControls } from '@/host/ask.ts'
import { captured, type Captured } from '@/host/goToIt.ts'
import type { RegistryView } from '@/host/registry.ts'
import {
  backToList,
  cannotShow,
  holdShown,
  keptWarm,
  listLine,
  NO_PANEL,
  openSession,
  panelShows,
  sessionsAt,
  stepWheel,
  viewAddress,
  type AgentView,
  type PanelSession,
  type PanelState,
} from '@/host/sessionPanel.ts'
import { framedAddress } from '@/host/theme.ts'
import type { Entry } from '@/shared/inbox.ts'
import { FramedView } from './FramedView.tsx'
import { IconButton } from './IconButton.tsx'

/**
 * The Spaces Map's side panel for one node (protocol 2.121.0, design §4): its agent sessions, from the Inbox record.
 * A conversation is framed ONLY when one waits for the person — "1 of N" with ◂ ▸ across all that wait — or when the
 * person opens one; otherwise the list, "kehikko · agent module · last line", whose last line is the Inbox's activity
 * text and never the conversation's. ← Sessions goes back to it. One frame is live and one kept warm. A module older
 * than the view contract says so in one line, with Open kehikko, which goes to the place instead. The rules are
 * `host/sessionPanel.ts`; this draws them.
 */

export interface MapPanelInputs {
  /** The open project's Inbox entries. */
  entries: readonly Entry[]
  registry: RegistryView | null
  theme: 'light' | 'dark'
  context: ModuleContext
  canvas: CanvasControls | null
  /** A kehikko of the project by key, as the person reads it. */
  kehikkoName(key: string): string | null
  /** Put the captured entries away as gone to (`postWent`). */
  went(project: number, keys: readonly Captured[]): void
  /** Go to an entry's place, as the Inbox does: the map closes first. */
  openPlace(entry: Entry): void
}

export interface SessionPanelProps extends MapPanelInputs {
  project: number
  /** The node's space path, and its name. */
  path: readonly string[]
  name: string
  views: ReadonlyMap<string, AgentView>
  /** A session Go to it named (`threadOf`), held as the panel opens. */
  focus?: string | null
}

export function SessionPanel({ project, path, name, views, focus = null, entries, registry, theme, context, canvas, kehikkoName, went, openPlace }: SessionPanelProps) {
  const sessions = useMemo(() => sessionsAt(entries, path), [entries, path])
  const [state, setState] = useState<PanelState>(() => (focus ? openSession(focus) : NO_PANEL))
  const shows = panelShows(sessions, state)
  /* What the panel shows is held, so the person answering its question does not swap the frame away. */
  useEffect(() => {
    const next = holdShown(state, shows)
    if (next !== state) setState(next)
  })
  const current = shows.kind === 'session' ? shows.session : null
  const [warm, setWarm] = useState<string[]>(() => keptWarm([], current?.key ?? null))
  useEffect(() => setWarm((was) => keptWarm(was, current?.key ?? null)), [current?.key])
  /* Drawn from now, not from the effect: the frame shown is there in this render. */
  const frames = keptWarm(warm, current?.key ?? null)
  const byKey = new Map(sessions.map((one) => [one.key, one]))

  return (
    <aside className="flex min-h-0 w-full flex-col border-l sm:w-[380px]" aria-label={`Sessions of ${name}`} data-map-panel={path.join('/')}>
      {shows.kind === 'list' ? (
        <SessionList name={name} sessions={sessions} kehikkoName={kehikkoName} onOpen={(key) => setState(openSession(key))} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5 border-b px-2 py-1.5 text-xs" data-map-panel-head>
            {sessions.length > 1 ? (
              <button type="button" className="text-muted-foreground hover:text-foreground" data-map-panel-back onClick={() => setState(backToList(state))}>
                ← Sessions
              </button>
            ) : null}
            <b className="min-w-0 truncate">{shows.session.name}</b>
            {shows.session.kehikko ? <span className="text-muted-foreground truncate">in kehikko {kehikkoName(shows.session.kehikko) ?? shows.session.kehikko}</span> : null}
            <span className="flex-1" />
            <Button variant="link" size="sm" className="h-auto p-0 text-xs" data-map-panel-open onClick={() => openPlace(shows.session.waiting ?? shows.session.newest)}>
              Open kehikko <ExternalLink aria-hidden className="size-3" />
            </Button>
          </div>
          {shows.of > 1 || (shows.of > 0 && shows.index < 0) ? (
            <div className="flex items-center gap-1.5 border-b px-2 py-1 text-xs" data-map-panel-wheel>
              <IconButton variant="outline" size="sm" className="h-5 px-1" label="Previous waiting" data-map-panel-prev onClick={() => setState(stepWheel(state, sessions, -1))}>
                <ChevronLeft aria-hidden className="size-3" />
              </IconButton>
              <span data-map-panel-count>{shows.index >= 0 ? `${shows.index + 1} of ${shows.of} waiting` : `${shows.of} waiting`}</span>
              <IconButton variant="outline" size="sm" className="h-5 px-1" label="Next waiting" data-map-panel-next onClick={() => setState(stepWheel(state, sessions, 1))}>
                <ChevronRight aria-hidden className="size-3" />
              </IconButton>
            </div>
          ) : null}
        </>
      )}
      <div className="relative min-h-0 flex-1" hidden={shows.kind === 'list'}>
        {frames.map((key) => {
          const session = byKey.get(key)
          if (!session) return null
          const live = key === current?.key && shows.kind === 'session'
          return <Framed key={key} project={project} session={session} live={live} entries={entries} views={views} registry={registry} theme={theme} context={context} canvas={canvas} went={went} openPlace={openPlace} />
        })}
      </div>
    </aside>
  )
}

/** The list when nothing is framed: each session's kehikko and module, and its last line of Inbox activity. */
function SessionList({ name, sessions, kehikkoName, onOpen }: { name: string; sessions: readonly PanelSession[]; kehikkoName(key: string): string | null; onOpen(key: string): void }) {
  const waiting = sessions.filter((one) => one.waiting).length
  return (
    <div className="flex min-h-0 flex-col" data-map-panel-list>
      <div className="flex items-center gap-1.5 border-b px-2 py-1.5 text-xs">
        <b className="truncate">{name}</b>
        <span className="text-muted-foreground ml-auto">{waiting ? `${waiting} waiting on you` : 'nothing here needs you'}</span>
      </div>
      {sessions.length === 0 ? <p className="text-muted-foreground p-2 text-xs">No agent sessions here yet.</p> : null}
      <ul className="min-h-0 overflow-y-auto">
        {sessions.map((session) => {
          const line = listLine(session, kehikkoName)
          return (
            <li key={session.key}>
              <button type="button" className="hover:bg-muted flex w-full flex-col items-start gap-0.5 border-b px-2 py-1.5 text-left text-xs" data-map-panel-row={session.key} onClick={() => onOpen(session.key)}>
                <span className="flex w-full items-center gap-1.5">
                  <span className="min-w-0 flex-1 truncate font-medium">{line.title}</span>
                  {session.waiting ? <span className="text-amber-600 dark:text-amber-400">waits for you</span> : null}
                  <span className="text-muted-foreground">Open</span>
                </span>
                <span className="text-muted-foreground w-full truncate" data-map-panel-last>
                  {line.last}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** One session framed (live) or kept warm (hidden); a module that cannot be framed says so, with Open kehikko. */
function Framed({
  project,
  session,
  live,
  entries,
  views,
  registry,
  theme,
  context,
  canvas,
  went,
  openPlace,
}: { project: number; session: PanelSession; live: boolean; views: ReadonlyMap<string, AgentView> } & Pick<MapPanelInputs, 'entries' | 'registry' | 'theme' | 'context' | 'canvas' | 'went' | 'openPlace'>) {
  const view = views.get(session.module)
  const presence = registry?.presences.find((one) => one.id === session.module)
  const framed = presence?.condition === 'ready' ? presence.module : undefined
  const address = view?.current && framed ? viewAddress(framed.entry, view.view, session.session) : null
  /* Captured when this frame is made (FramedView reads it once, on mount): only these are put away by its landing. */
  const [land] = useState(() =>
    session.waiting ? { item: session.waiting.id, keys: captured(entries, session.waiting), clear: (keys: readonly Captured[]) => went(project, keys) } : null,
  )
  if (!address || !framed) {
    return live ? (
      <p className="p-3 text-xs" data-map-panel-fallback={session.module}>
        {cannotShow(view?.name ?? session.name)}{' '}
        <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => openPlace(session.waiting ?? session.newest)}>
          Open kehikko
        </Button>
      </p>
    ) : null
  }
  return (
    <FramedView
      framed={framed}
      src={framedAddress(address, theme, Boolean(framed.build))}
      title={`${session.name}: ${session.waiting ? 'waits for you' : 'conversation'}`}
      context={context}
      canvas={canvas}
      land={land}
      hidden={!live}
      className="bg-card absolute inset-0 h-full w-full border-0"
    />
  )
}
