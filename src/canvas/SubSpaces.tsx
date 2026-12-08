import { Play, Square } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { onMapChanged } from '@/host/mapClient.ts'
import { PARENTS_DOOR, type ParentsDone, type ParentsDoor } from '@/host/parentsClient.ts'
import { SUB_SPACES_WORDS, subSpacesControl, type ParentLine, type ParentsView } from '@/shared/orchestrator.ts'
import { Hint } from './Hint.tsx'

/**
 * A space's sub-spaces in its header (protocol 2.128.0): ONE control whose state changes. "Start sub-spaces" while the
 * space on screen does not run them, "Stop" while it does (`subSpacesControl`). The same rule at Root and at every
 * depth; nothing is drawn for a space with no sub-spaces, or while Map and flows is off.
 *
 * What a space's conversation did in its sub-spaces is not here: each act is an item of the Inbox, with Take back on
 * the item (`parentActItem`). Under 640 pixels the control is its icon alone; its tooltip and its accessible name say
 * the words, and what the press came to is said to a screen reader and in the tooltip.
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

/** The control for the bar, for the project and the space on screen (`[]`: Root): null where there is none. */
export function useSubSpaces(project: { id: number; missing?: boolean } | null, space: readonly string[]): ReactNode {
  const id = project && !project.missing ? project.id : null
  const [view, setView] = useParents(id)
  return id === null ? null : <SubSpaces project={id} space={space} view={view} onView={setView} />
}

const sameIds = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((one, at) => one === b[at])

export function SubSpaces({
  project,
  space,
  view,
  onView,
  door = PARENTS_DOOR,
}: {
  project: number
  space: readonly string[]
  view: ParentsView | null
  onView(view: ParentsView): void
  door?: Pick<ParentsDoor, 'start' | 'stop'>
}) {
  const [said, setSaid] = useState<{ text: string; trouble: boolean } | null>(null)
  const line: ParentLine | undefined = view?.mapOn ? view.parents.find((one) => sameIds(one.ids, space)) : undefined
  /* What a press said belongs to the space it was pressed in. */
  useEffect(() => setSaid(null), [project, space.join('/')])
  if (!view || !line) return null
  const control = subSpacesControl(line, view.never)
  const name = line.names.at(-1) ?? ''
  const done = (got: ParentsDone) => {
    if (got.ok) {
      setSaid(got.said ? { text: got.said, trouble: false } : null)
      onView(got.view)
    } else setSaid({ text: got.why, trouble: true })
  }
  const stop = control.kind === 'stop'
  const label = stop ? SUB_SPACES_WORDS.stop : SUB_SPACES_WORDS.start
  const about = stop ? SUB_SPACES_WORDS.stopAbout(name) : control.can ? SUB_SPACES_WORDS.startAbout(name) : control.why
  const press = () => {
    if (stop) {
      if (line.id !== null) void door.stop(project, line.id).then(done)
    } else if (control.can) void door.start(project, line.ids).then(done)
  }
  const disabled = !stop && !control.can
  const Icon = stop ? Square : Play
  const button = (
    <Button
      variant={stop ? 'destructive' : 'ghost'}
      size="sm"
      className="h-6 shrink-0 gap-1 px-1.5 text-xs"
      data-sub-spaces={stop ? 'stop' : 'start'}
      aria-label={stop ? `${label} ${name}’s sub-spaces` : `${label} of ${name}`}
      aria-description={about}
      disabled={disabled}
      onClick={press}
    >
      <Icon aria-hidden className="size-3.5" />
      <span className="max-[640px]:hidden">{label}</span>
    </Button>
  )
  return (
    <>
      <Hint
        label={
          <>
            {label}
            <span className="mt-0.5 block opacity-80">{said?.text ?? about}</span>
          </>
        }
      >
        {/* Disabled, it still says why: a disabled button gets no pointer events, so the tooltip is on a wrapper. */}
        {disabled ? <span className="inline-flex shrink-0">{button}</span> : button}
      </Hint>
      <span className="sr-only" role={said?.trouble ? 'alert' : 'status'} aria-live="polite" data-sub-spaces-said>
        {said?.text ?? ''}
      </span>
    </>
  )
}
