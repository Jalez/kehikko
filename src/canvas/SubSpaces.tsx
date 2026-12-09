import { LoaderCircle, Play, Square } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { PARENTS_DOOR, type ParentsDone, type ParentsDoor } from '@/host/parentsClient.ts'
import { onSpacesChanged } from '@/host/spacesNews.ts'
import { SUB_SPACES_WORDS, subSpacesControl, type ParentLine, type ParentsView } from '@/shared/orchestrator.ts'
import { SAID_FOR_MS } from './HeaderMenus.tsx'
import { IconButton } from './IconButton.tsx'

/**
 * A space's sub-spaces in its header (protocol 2.128.0): ONE control whose state changes. "Start sub-spaces" while the
 * space on screen does not run them, "Stop" while it does (`subSpacesControl`). The same rule at Root and at every
 * depth; nothing is drawn for a space with no sub-spaces.
 *
 * What a space's conversation did in its sub-spaces is not here: each act is an item of the Inbox, with Take back on
 * the item (`parentActItem`). Under 640 pixels the control is its icon alone (`IconButton`: its tooltip and its
 * accessible name say the words).
 *
 * A press is never silent. While it is in hand the control says "Stopping…" (or "Starting…"), is busy, and a second
 * press sends nothing — Stop waits for each run's module to answer, up to eight seconds. What it came to — done, or why
 * not — stands open in the tooltip for a moment without a hover (`Hint`'s `said`: a press closes an ordinary tooltip,
 * so a sentence put only there was never seen), and is said to a screen reader; then the control shows the true state.
 */

/** The parents of a project, read again whenever the host says its spaces changed, and every half minute. */
export function useParents(project: number | null, door: Pick<ParentsDoor, 'load'> = PARENTS_DOOR): [ParentsView | null, (view: ParentsView) => void] {
  const [view, setView] = useState<ParentsView | null>(null)
  useEffect(() => {
    setView(null)
    if (project === null) return
    let live = true
    const read = () => void door.load(project).then((got) => live && setView(got))
    read()
    const off = onSpacesChanged((changed) => changed === project && read())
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
  /* The press in hand, and the place it was pressed in: an answer speaks only for the place still on screen. */
  const [inHand, setInHand] = useState<'stop' | 'start' | null>(null)
  const place = `${project}:${space.join('/')}`
  const placeNow = useRef(place)
  placeNow.current = place
  const line: ParentLine | undefined = view?.parents.find((one) => sameIds(one.ids, space))
  /* What a press said belongs to the space it was pressed in. */
  useEffect(() => {
    setSaid(null)
    setInHand(null)
  }, [place])
  /* A sentence stands for long enough to read, then the tooltip is an ordinary one again. */
  useEffect(() => {
    if (!said) return
    const timer = window.setTimeout(() => setSaid(null), SAID_FOR_MS)
    return () => window.clearTimeout(timer)
  }, [said])
  if (!view || !line) return null
  const control = subSpacesControl(line, view.never)
  const name = line.names.at(-1) ?? ''
  const send = (kind: 'stop' | 'start', ask: () => Promise<ParentsDone>) => {
    const from = place
    setInHand(kind)
    setSaid(null)
    void ask()
      .catch((): ParentsDone => ({ ok: false, why: 'Kehikot did not answer.' }))
      .then((got) => {
        if (placeNow.current !== from) return
        setInHand(null)
        if (got.ok) {
          setSaid({ text: got.said || (kind === 'stop' ? 'Stopped.' : 'Started.'), trouble: false })
          onView(got.view)
        } else setSaid({ text: got.why || 'Kehikot did not say why.', trouble: true })
      })
  }
  const stop = inHand ? inHand === 'stop' : control.kind === 'stop'
  const label = inHand === 'stop' ? SUB_SPACES_WORDS.stopping : inHand === 'start' ? SUB_SPACES_WORDS.starting : stop ? SUB_SPACES_WORDS.stop : SUB_SPACES_WORDS.start
  const about = stop ? SUB_SPACES_WORDS.stopAbout(name) : control.kind === 'start' && !control.can ? control.why : SUB_SPACES_WORDS.startAbout(name)
  const press = () => {
    if (inHand) return
    if (control.kind === 'stop') {
      /* A space that runs its sub-spaces always has its row; should it not, that is said rather than nothing. */
      if (line.id === null) setSaid({ text: 'That space has nothing to stop.', trouble: true })
      else send('stop', () => door.stop(project, line.id!))
    } else if (control.can) send('start', () => door.start(project, line.ids))
  }
  const disabled = !inHand && control.kind === 'start' && !control.can
  const Icon = inHand ? LoaderCircle : stop ? Square : Play
  return (
    <>
      <IconButton
        label={stop ? `${label} ${name}’s sub-spaces` : `${label} of ${name}`}
        about={about}
        said={said ? { text: said.text, tone: said.trouble ? 'refused' : 'noted' } : null}
        variant={stop ? 'destructive' : 'ghost'}
        size="sm"
        className="h-6 shrink-0 gap-1 px-1.5 text-xs"
        data-sub-spaces={stop ? 'stop' : 'start'}
        data-sub-spaces-busy={inHand ? '' : undefined}
        aria-busy={inHand ? true : undefined}
        aria-disabled={inHand ? true : undefined}
        disabled={disabled}
        onClick={press}
      >
        <Icon aria-hidden className={`size-3.5 ${inHand ? 'motion-safe:animate-spin' : ''}`} />
        <span className="max-[640px]:hidden">{label}</span>
      </IconButton>
      <span className="sr-only" role={said?.trouble ? 'alert' : 'status'} aria-live="polite" data-sub-spaces-said>
        {said?.text ?? ''}
      </span>
    </>
  )
}
