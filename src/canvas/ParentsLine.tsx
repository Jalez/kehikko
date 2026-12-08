import { Eye, Workflow } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.tsx'
import { PARENTS_DOOR, type ParentsDone, type ParentsDoor } from '@/host/parentsClient.ts'
import { onMapChanged } from '@/host/mapClient.ts'
import { busyParent, parentsLine, type ParentLine, type ParentsView } from '@/shared/orchestrator.ts'

/**
 * Parent spaces in the bar (protocol 2.128.0): one line while a space runs its sub-spaces with business — how many
 * runs it started are at work, what waits in its queue, how many watches are open — and, per such space, its Log and
 * one Stop that halts it and everything it started. Stopped, it says so and Stop becomes Resume — both the person's
 * presses. The log lists every act with Take back where it can be done (a start stops its run, a link is removed, a
 * watch is removed; an answer cannot be taken back). Nothing is drawn while no space has business, or Map and flows is
 * off.
 */

/** The parents of a project, read again whenever the host says its map changed, and every half minute. */
export function useParents(project: number | null, door: Pick<ParentsDoor, 'load'> = PARENTS_DOOR): [ParentsView | null, (view: ParentsView) => void] {
  const [view, setView] = useState<ParentsView | null>(null)
  useEffect(() => {
    setView(null)
    if (project === null) return
    let live = true
    const read = () => void door.load(project).then((got) => live && setView(got))
    read()
    const off = onMapChanged((changed) => changed === project && read())
    const timer = setInterval(read, 30_000)
    return () => {
      live = false
      off()
      clearInterval(timer)
    }
  }, [project, door])
  return [view, setView]
}

/** The line for the bar, for the project on screen: null where there is none (a missing project, no project). */
export function useParentsBar(project: { id: number; missing?: boolean } | null): ReactNode {
  const id = project && !project.missing ? project.id : null
  const [view, setView] = useParents(id)
  return id === null ? null : <ParentsLine project={id} view={view} onView={setView} />
}

const when = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

export function ParentsLine({
  project,
  view,
  onView,
  door = PARENTS_DOOR,
}: {
  project: number
  view: ParentsView | null
  onView(view: ParentsView): void
  door?: Pick<ParentsDoor, 'stop' | 'resume' | 'takeBack'>
}) {
  const [trouble, setTrouble] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  if (!view || !view.mapOn) return null
  const busy = view.parents.filter((one) => one.id !== null && busyParent(one))
  const line = parentsLine(busy)
  if (!line) return null
  const done = (got: ParentsDone) => {
    if (got.ok) {
      setTrouble(null)
      setSaid(got.said ?? null)
      onView(got.view)
    } else setTrouble(got.why)
  }
  const stopped = busy.every((one) => one.stoppedAt !== null)
  return (
    <div className="flex shrink-0 items-center gap-1 text-xs" data-parents-line role="status" aria-live="polite">
      <Workflow aria-hidden className={`size-3.5 ${stopped ? 'text-muted-foreground' : 'text-emerald-600'}`} />
      <span className="max-w-[28ch] truncate max-[640px]:hidden" data-parents-said>
        {line}
      </span>
      {/* After Stop, what each run's module said, in words — a run that could not be stopped, and why, is held apart. */}
      {said ? (
        <span className="text-muted-foreground max-w-[24ch] truncate max-[900px]:sr-only" data-parents-stop-said title={said}>
          {said}
        </span>
      ) : null}
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs" data-parents-log-button aria-haspopup="dialog">
            {busy.length === 1 ? 'Log' : 'Spaces'}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="max-h-[70vh] w-96 max-w-[90vw] overflow-auto p-3" data-parents-log>
          {busy.map((one) => (
            <ParentLog key={one.id} project={project} line={one} door={door} done={done} />
          ))}
          {said ? <p className="mt-2 text-xs">{said}</p> : null}
          {trouble ? (
            <p role="alert" className="text-destructive mt-2 text-xs">
              {trouble}
            </p>
          ) : null}
        </PopoverContent>
      </Popover>
      {busy.length === 1 ? <StopButton project={project} line={busy[0]!} door={door} done={done} /> : null}
      {trouble ? <span className="sr-only">{trouble}</span> : null}
    </div>
  )
}

function StopButton({ project, line, door, done }: { project: number; line: ParentLine; door: Pick<ParentsDoor, 'stop' | 'resume'>; done(got: ParentsDone): void }) {
  const name = line.names.at(-1) ?? ''
  return line.stoppedAt !== null ? (
    <Button variant="outline" size="sm" className="h-6 px-1.5 text-xs" data-parents-resume={line.ids.join('/')} aria-label={`Resume ${name}’s running of its sub-spaces`} onClick={() => void door.resume(project, line.id!).then(done)}>
      Resume
    </Button>
  ) : (
    <Button variant="destructive" size="sm" className="h-6 px-1.5 text-xs" data-parents-stop={line.ids.join('/')} aria-label={`Stop ${name}’s running of its sub-spaces and everything it started`} onClick={() => void door.stop(project, line.id!).then(done)}>
      Stop
    </Button>
  )
}

/** One parent's section of the popover: its name and live conversation, its watches, its acts, and its Stop. */
function ParentLog({ project, line, door, done }: { project: number; line: ParentLine; door: Pick<ParentsDoor, 'stop' | 'resume' | 'takeBack'>; done(got: ParentsDone): void }) {
  const parent = line.id!
  const live = line.live[0]
  return (
    <section className="mb-3 last:mb-0" data-parent-log={line.ids.join('/')} aria-label={line.names.join(' › ')}>
      <div className="mb-1 flex items-center justify-between gap-2">
        <h3 className="min-w-0 truncate text-sm font-semibold">{line.names.join(' › ')}</h3>
        <StopButton project={project} line={line} door={door} done={done} />
      </div>
      <p className="text-muted-foreground mb-1">{live ? `${live.name} ${live.session}` : 'No live conversation: its sub-spaces work with you directly.'}</p>
      {line.watches.length ? (
        <div className="mb-2 space-y-1" aria-label="Open watches">
          {line.watches.map((one) => (
            <div key={one.id} className="flex items-start justify-between gap-2" data-parent-watch={one.id}>
              <span className="min-w-0">
                <Eye aria-hidden className="mr-1 inline size-3" />
                {one.about}, when {one.when}: <span className="text-muted-foreground">{one.why}</span>
              </span>
              {one.log !== null ? (
                <Button variant="outline" size="sm" className="h-6 shrink-0 px-1.5 text-xs" onClick={() => void door.takeBack(project, parent, one.log!).then(done)}>
                  Remove
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
      {line.log.length === 0 ? <p className="text-muted-foreground">Nothing yet.</p> : null}
      <ol className="max-h-72 space-y-1 overflow-auto">
        {line.log.map((act) => (
          <li key={act.id} className="flex items-start justify-between gap-2" data-parent-act={act.id} data-act={act.act}>
            <span className={`min-w-0 ${act.takenBack !== null ? 'text-muted-foreground line-through' : ''}`}>
              <span className="text-muted-foreground tabular-nums">{when(act.at)}</span> {act.said}
              {act.act === 'answer' ? <span className="text-muted-foreground"> (an answer cannot be taken back)</span> : null}
            </span>
            {act.canTakeBack ? (
              <Button variant="outline" size="sm" className="h-6 shrink-0 px-1.5 text-xs" data-take-back={act.id} onClick={() => void door.takeBack(project, parent, act.id).then(done)}>
                Take back
              </Button>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  )
}
