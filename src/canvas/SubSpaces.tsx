import { ChevronDown, ListOrdered, ListPlus, LoaderCircle, Play, Square, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu.tsx'
import { PARENTS_DOOR, type ParentsDone, type ParentsDoor } from '@/host/parentsClient.ts'
import { NEWS_SAFETY_MS } from 'kehikot-module-protocol'
import { onReadsChanged } from '@/host/readsNews.ts'
import { SUB_SPACES_WORDS, subSpacesControl, type ParentLine, type ParentsView, type SubSpacesAsk } from '@/shared/orchestrator.ts'
import { planningIn } from '@/shared/planning.ts'
import { ROOT_SPACE_NAME } from '@/shared/spaces.ts'
import { SAID_FOR_MS } from './HeaderMenus.tsx'
import { IconButton } from './IconButton.tsx'
import { PlanningControl } from './PlanningControl.tsx'

/**
 * A space's sub-spaces in its header (protocol 2.128.0): ONE control whose state changes, always there, the same rule
 * at Root and at every depth (`subSpacesControl`):
 *
 *  - no sub-spaces: "Plan sub-spaces" asks the space's conversation to propose sub-spaces and one roadmap;
 *  - sub-spaces not one chain: "Organize" asks it to turn them into one roadmap;
 *  - a roadmap not running: "Start sub-spaces"; running: "Stop".
 *
 * Plan and Organize change nothing themselves: the conversation proposes and waits for the person's yes, and with no
 * conversation in the space Kehikot starts one with the kehikko's agent (`Orchestration.ask`). Beside Start and Stop,
 * a small menu holds "Organize sub-spaces", so the person can reorganize at any time. Once asked, the request is in hand
 * until the conversation has proposed: the control is "Planning sub-spaces…" with an X to cancel it, as the server holds
 * it for every page (`PlanningControl`, `ParentsView.planning`).
 *
 * What a space's conversation did in its sub-spaces is not here: each act is an item of the Inbox, with Take back on
 * the item (`parentActItem`). Under 640 pixels the control is its icon alone (`IconButton`: its tooltip and its
 * accessible name say the words).
 *
 * A press is never silent. While it is in hand the control says "Asking…", "Stopping…" or "Starting…", is busy, and a
 * second press sends nothing — Stop waits for each run's module to answer, up to eight seconds. What it came to — done,
 * or why not — stands open in the tooltip for a moment without a hover (`Hint`'s `said`: a press closes an ordinary
 * tooltip, so a sentence put only there was never seen), and is said to a screen reader; then the control shows the
 * true state.
 */

/**
 * The parents of a project, read again when the host says the view moved (`reads` of `parents`, the `orchestration`
 * topic): the host works the view out on every change of the spaces and every turn of the Inbox (`ParentsNews`), and
 * says so only when it is not what it last said. Protocol 2.179.0: no longer on every change of the spaces as well,
 * which read the same answer again on most of them. Pushed, with a slow safety-net read (`NEWS_SAFETY_MS`).
 */
export function useParents(project: number | null, door: Pick<ParentsDoor, 'load'> = PARENTS_DOOR): [ParentsView | null, (view: ParentsView) => void] {
  const [view, setView] = useState<ParentsView | null>(null)
  useEffect(() => {
    setView(null)
    if (project === null) return
    let live = true
    const read = () => void door.load(project).then((got) => live && setView(got))
    read()
    const offReads = onReadsChanged('parents', (changed) => changed === project && read())
    /* Push is never the only way: read again on this slow clock while the page is on screen. */
    const safety = setInterval(() => document.visibilityState === 'visible' && read(), NEWS_SAFETY_MS) // kehikot-polling: allow safety net — push is never the only way news arrives
    return () => {
      live = false
      offReads()
      clearInterval(safety)
    }
  }, [project, door])
  return [view, setView]
}

/**
 * The control for the bar, for the project and the space on screen (`space`, its ids; `[]`: Root, with `here` null)
 * on the kehikko open (`open`, when it is this project's): null with no project.
 */
export function useSubSpaces(
  project: { id: number; missing?: boolean } | null,
  space: readonly string[],
  here: { path: readonly { name: string }[] } | null,
  open: { project?: number | null; key?: string | null } | null,
): ReactNode {
  const id = project && !project.missing ? project.id : null
  const [view, setView] = useParents(id)
  if (id === null) return null
  const name = here?.path.at(-1)?.name || ROOT_SPACE_NAME
  const kehikko = open?.project === id ? (open.key ?? null) : null
  return <SubSpaces project={id} space={space} name={name} kehikko={kehikko} view={view} onView={setView} />
}

const sameIds = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((one, at) => one === b[at])

type Press = 'stop' | 'start' | 'ask' | 'cancel'

export function SubSpaces({
  project,
  space,
  name,
  kehikko = null,
  view,
  onView,
  door = PARENTS_DOOR,
}: {
  project: number
  space: readonly string[]
  /** The space's own name ("Root" at Root): what the words say of a space the view does not list. */
  name: string
  kehikko?: string | null
  view: ParentsView | null
  onView(view: ParentsView): void
  door?: Pick<ParentsDoor, 'start' | 'stop' | 'ask' | 'cancel'>
}) {
  const [said, setSaid] = useState<{ text: string; trouble: boolean } | null>(null)
  /* The press in hand, and the place it was pressed in: an answer speaks only for the place still on screen. */
  const [inHand, setInHand] = useState<Press | null>(null)
  const place = `${project}:${space.join('/')}`
  const placeNow = useRef(place)
  placeNow.current = place
  /* The menu handing focus back to its trigger as it closes: that focus raises no tooltip (`focusAfter`'s rule). */
  const returning = useRef(false)
  const returnFocus = () => {
    returning.current = true
    window.requestAnimationFrame(() => void (returning.current = false))
  }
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
  if (!view) return null
  const control = subSpacesControl(line, view.never)
  const own = line?.names.at(-1) || name
  const send = (kind: Press, asked: () => Promise<ParentsDone>, done: string) => {
    if (inHand) return
    const from = place
    setInHand(kind)
    setSaid(null)
    void asked()
      .catch((): ParentsDone => ({ ok: false, why: 'Kehikot did not answer.' }))
      .then((got) => {
        if (placeNow.current !== from) return
        setInHand(null)
        if (got.ok) {
          setSaid({ text: got.said || done, trouble: false })
          onView(got.view)
        } else setSaid({ text: got.why || 'Kehikot did not say why.', trouble: true })
      })
  }
  const ask = (kind: SubSpacesAsk) => send('ask', () => door.ask(project, space, kind, kehikko), 'Asked.')
  const press = () => {
    if (control.kind === 'plan' || control.kind === 'organize') ask(control.kind)
    else if (control.kind === 'stop') {
      /* A space that runs its sub-spaces always has its row; should it not, that is said rather than nothing. */
      if (line?.id == null) setSaid({ text: 'That space has nothing to stop.', trouble: true })
      else send('stop', () => door.stop(project, line.id!), 'Stopped.')
    } else if (control.can) send('start', () => door.start(project, space), 'Started.')
  }
  const spoken = (
    <span className="sr-only" role={said?.trouble ? 'alert' : 'status'} aria-live="polite" data-sub-spaces-said>
      {said?.text ?? ''}
    </span>
  )
  /* A Plan sub-spaces or Organize request in hand, as the server holds it: "Planning sub-spaces…" and its Cancel. */
  const planning = planningIn(view.planning, space)
  if (planning) {
    return (
      <>
        <PlanningControl
          line={planning}
          name={own}
          said={said ? { text: said.text, tone: said.trouble ? 'refused' : 'noted' } : null}
          cancelling={inHand === 'cancel'}
          onCancel={() => send('cancel', () => door.cancel(project, space), 'Cancelled.')}
        />
        {spoken}
      </>
    )
  }
  const look = lookOf(control, inHand, own)
  const disabled = !inHand && control.kind === 'start' && !control.can
  /* Beside Start and Stop: Organize, at any time. Plan and Organize are the control itself. */
  const menu = control.kind === 'start' || control.kind === 'stop'
  const Icon = inHand ? LoaderCircle : look.icon
  return (
    <>
      <span className="inline-flex shrink-0 items-center" data-sub-spaces-control={control.kind}>
        <IconButton
          label={look.label}
          about={look.about}
          said={said ? { text: said.text, tone: said.trouble ? 'refused' : 'noted' } : null}
          variant={look.destructive ? 'destructive' : 'ghost'}
          size="sm"
          className={`h-6 shrink-0 gap-1 px-1.5 text-xs ${menu ? 'rounded-r-none' : ''}`}
          data-sub-spaces={look.state}
          data-sub-spaces-busy={inHand ? '' : undefined}
          aria-busy={inHand ? true : undefined}
          aria-disabled={inHand ? true : undefined}
          disabled={disabled}
          onClick={press}
        >
          <Icon aria-hidden className={`size-3.5 ${inHand ? 'motion-safe:animate-spin' : ''}`} />
          <span className="max-[640px]:hidden">{look.word}</span>
        </IconButton>
        {menu ? (
          <DropdownMenu onOpenChange={(open) => !open && returnFocus()}>
            <DropdownMenuTrigger asChild>
              <IconButton
                label={SUB_SPACES_WORDS.more(own)}
                quiet={returning}
                variant={look.destructive ? 'destructive' : 'ghost'}
                size="sm"
                className="size-6 shrink-0 rounded-l-none px-0"
                data-sub-spaces-menu=""
                disabled={inHand !== null}
              >
                <ChevronDown aria-hidden className="size-3" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-[min(15rem,calc(100vw-1rem))]">
              <DropdownMenuItem data-sub-spaces-item="organize" onSelect={() => ask('organize')}>
                <ListOrdered aria-hidden />
                <span className="min-w-0">
                  <span className="block">{SUB_SPACES_WORDS.organizeItem}</span>
                  <span className="text-muted-foreground block text-xs">{SUB_SPACES_WORDS.organizeAbout(own)}</span>
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </span>
      {spoken}
    </>
  )
}

interface Look {
  state: 'plan' | 'organize' | 'start' | 'stop'
  word: string
  label: string
  about: string
  icon: LucideIcon
  destructive: boolean
}

/** What the control shows: its word, its accessible name, what it does, its icon. A press in hand says so whatever was pressed. */
function lookOf(control: ReturnType<typeof subSpacesControl>, inHand: Press | null, name: string): Look {
  const busy = inHand === 'stop' ? SUB_SPACES_WORDS.stopping : inHand === 'start' ? SUB_SPACES_WORDS.starting : inHand === 'ask' ? SUB_SPACES_WORDS.asking : null
  if (control.kind === 'plan') {
    const word = busy ?? SUB_SPACES_WORDS.plan
    return { state: 'plan', word, label: `${word} for ${name}`, about: SUB_SPACES_WORDS.planAbout(name), icon: ListPlus, destructive: false }
  }
  if (control.kind === 'organize') {
    const word = busy ?? SUB_SPACES_WORDS.organize
    return { state: 'organize', word, label: `${word} ${name}’s sub-spaces`, about: SUB_SPACES_WORDS.organizeAbout(name), icon: ListOrdered, destructive: false }
  }
  /* While Stop is in hand the control stays the stop it was; while Start is, the start. */
  const stop = inHand === 'stop' || (inHand !== 'start' && control.kind === 'stop')
  const word = busy ?? (stop ? SUB_SPACES_WORDS.stop : SUB_SPACES_WORDS.start)
  if (stop) return { state: 'stop', word, label: `${word} ${name}’s sub-spaces`, about: SUB_SPACES_WORDS.stopAbout(name), icon: Square, destructive: true }
  return { state: 'start', word, label: `${word} of ${name}`, about: control.kind === 'start' && !control.can ? control.why : SUB_SPACES_WORDS.startAbout(name), icon: Play, destructive: false }
}
