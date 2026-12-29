import { placeSpaceIds } from 'kehikot-module-protocol'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal'
import { postKehikkoSettings } from '@/host/kehikkoSettingsClient.ts'
import { openModuleList } from '@/host/moduleList.ts'
import type { Asking } from '@/host/serviceCalls.ts'
import { fetchStart, postStart } from '@/host/serviceCallsClient.ts'
import { openUpdates } from '@/host/updates.ts'
import { START_SAYS, STEP_SAYS, startSaid, stepRunsSaid, type StartOffer, type StartState, type StepOffer } from '@/shared/serviceCalls.ts'
import { baseSaid } from '@/shared/spaceCheckout.ts'
import { AgentPick } from './AgentPick.tsx'

/**
 * A module's page asks to have an agent started (`services.call`, protocol 2.116.0): the host's own
 * question, every time, before anything is sent. It says which module asks, which agent would do it (the
 * kehikko's primary, or the cubes Adopt asks with), where it works and is kept, and shows the title and
 * the WHOLE brief as plain text, exactly as it is sent. Start or Cancel; nothing is started by opening it,
 * and there is no "do not ask again".
 *
 * Started, it stays and says how far it got, read again on the host's news and never on a clock, with Open
 * to go to the conversation; every failure is in words, with another try. The same title and brief started
 * a moment ago is shown as it stands instead of being started again.
 *
 * A call for a step of the module's plan (protocol 2.117.0) works in a space of its own and that space's worktree:
 * the dialog shows the space, the folder, the branch and what it starts from with how old that is, as they are or
 * as Start would make them (`StepRows`), and whether the agent is given that folder or works in the project folder.
 * Making them is after Start, may take a minute or two, and is said while it lasts.
 *
 * The focus begins on the text, never on Start, and Start answers no press in the dialog's first moments:
 * a press meant for the module's page, where the dialog now lies, starts nothing.
 */

/** How long Start waits before it takes a press. */
export const ARMED_AFTER_MS = 600

export const START_DIALOG = {
  title: 'Start an agent?',
  cancel: 'Cancel',
  close: 'Close',
  start: 'Start',
  again: 'Start again',
  retry: 'Try again',
  open: 'Open',
  add: 'Add an agent module',
  which: 'Which agent should start it?',
  cubes: 'Agents that can start it',
  brief: 'What it is told, exactly as it is sent',
  exact: 'This is all it is given, as plain text. The module wrote it; Kehikot did not.',
  had: 'The same was started here a moment ago, so it is not started twice.',
  making: 'Making its space…',
  /* A module's stop of a conversation it started (protocol 2.125.0): the same dialog, the same fresh press. */
  stopTitle: 'Stop a conversation?',
  stop: 'Stop',
  stopping: 'Stopping…',
  stopExact: 'This is the reason Kehikot gives the agent with the stop. Nothing else is sent.',
} as const

/** What the dialog's head says of who asks for what: a start, or a stop of a conversation the module started. */
export const askedSaid = (offer: Pick<StartOffer, 'op' | 'from'>): string =>
  offer.op === 'stop' ? `${offer.from.name} asks Kehikot to stop a conversation it started.` : `${offer.from.name} asks Kehikot to start a conversation with an agent.`

export interface StartDialogProps {
  asking: Asking
  /** Where the conversation is kept, in words. */
  kept: string
  /** Moves when the host's record did: how the start stands is read again then. */
  news?: string | number
  /** Go to the conversation, in its agent's container; the dialog closes. */
  onOpen(state: StartState): void
  /** `dismissed`: the person was asked, and started nothing. */
  onClose(dismissed: boolean): void
  /** For tests. */
  armedAfter?: number
  makePrimary?(kehikko: number, module: string): Promise<unknown>
}

/** "1,204 characters, 18 lines": how much there is to read, wherever the dialog is scrolled to. */
export const sizeSaid = (text: string): string => {
  const lines = text.split('\n').length
  return `${text.length.toLocaleString('en-US')} ${text.length === 1 ? 'character' : 'characters'}, ${lines} ${lines === 1 ? 'line' : 'lines'}`
}

/** The start, from the press: how far it got, and what the person may do about it. */
function useStart({ asking, news, makePrimary }: Pick<StartDialogProps, 'asking' | 'news'> & { makePrimary(kehikko: number, module: string): Promise<unknown> }) {
  const { offer } = asking
  const [state, setState] = useState<StartState | null>(offer.had)
  const [busy, setBusy] = useState(false)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const begin = async (agent: { module: string; name: string }, primaryOf: number | null, again: boolean) => {
    setBusy(true)
    let trouble: string | null = null
    if (primaryOf !== null) await makePrimary(primaryOf, agent.module).catch((error: unknown) => (trouble = error instanceof Error ? error.message : String(error)))
    const got = trouble === null ? await postStart(asking.call, asking.from, agent, again) : null
    if (!live.current) return
    setBusy(false)
    setState(got ?? { id: 0, agent, title: offer.title, phase: 'failed', why: `${agent.name} could not be made the primary agent, so nothing was started: ${trouble}`, where: null, session: null, at: Date.now() })
  }
  const id = state?.id ?? 0
  const waiting = state?.phase === 'starting' && id > 0
  useEffect(() => {
    if (!waiting) return
    let current = true
    void fetchStart(asking.call.project, id).then((got) => current && got && setState(got))
    return () => {
      current = false
    }
  }, [waiting, id, news, asking.call.project])
  return { state, busy, begin }
}

/** Whether Start takes a press yet. */
function useArmed(after: number): boolean {
  const [armed, setArmed] = useState(after <= 0)
  useEffect(() => {
    if (after <= 0) return
    const timer = setTimeout(() => setArmed(true), after)
    return () => clearTimeout(timer)
  }, [after])
  return armed
}

export function StartDialog({ asking, kept, news, onOpen, onClose, armedAfter = ARMED_AFTER_MS, makePrimary = (id, module) => postKehikkoSettings(id, { primary: module }, asking.offer.agentSpace ?? placeSpaceIds(asking.from).join('/')) }: StartDialogProps) {
  const { offer } = asking
  const { state, busy, begin } = useStart({ asking, news, makePrimary })
  const armed = useArmed(armedAfter)
  const [picked, setPicked] = useState<string | null>(null)
  const [primary, setPrimary] = useState(true)

  const choosing = offer.agent === null && offer.choose.length > 0
  const agent = offer.agent ?? offer.choose.find((one) => one.module === picked) ?? offer.choose[0] ?? null
  /* Only an agent ON the kehikko can be its primary. */
  const canBePrimary = choosing && offer.placed && offer.at ? offer.at.id : null
  const asked = state === null && agent !== null
  const stopping = offer.op === 'stop'
  const again = !stopping && state !== null && (state.phase === 'failed' || state.phase === 'unknown') && agent !== null
  const start = () => agent && void begin(agent, state === null && primary ? canBePrimary : null, state?.phase === 'unknown')
  const close = () => onClose(state === null)

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <ModalContent data-start-dialog="" className="sm:max-w-2xl" onOpenAutoFocus={onText}>
        <ModalHeader title={stopping ? START_DIALOG.stopTitle : START_DIALOG.title} titleClassName="text-base" description={askedSaid(offer)} descriptionClassName="text-sm" />
        <ModalBody>
          {!agent && !state ? <NoAgent update={offer.update} /> : null}
          {choosing && state === null ? (
            <AgentPick
              id="start-primary"
              agents={offer.choose}
              title={START_DIALOG.which}
              label={START_DIALOG.cubes}
              picked={agent?.module ?? null}
              onPick={setPicked}
              primary={canBePrimary === null ? null : primary}
              onPrimary={setPrimary}
            />
          ) : null}
          <About offer={offer} agent={state?.agent ?? agent} kept={kept} />
          <Brief offer={offer} />
        </ModalBody>
        {state ? <Outcome state={state} had={offer.had !== null && state.id === offer.had.id} /> : null}
        <ModalFooter>
          <Button variant="ghost" size="sm" onClick={close} data-start-cancel="">
            {state === null && agent ? START_DIALOG.cancel : START_DIALOG.close}
          </Button>
          {!agent && !state ? <AddAgent update={offer.update} onGo={() => onClose(true)} /> : null}
          {again ? (
            <Button variant="outline" size="sm" disabled={busy} onClick={start} data-start-again="">
              {state.phase === 'unknown' ? START_DIALOG.again : START_DIALOG.retry}
            </Button>
          ) : null}
          {state && state.session !== null && state.phase !== 'failed' ? (
            <Button size="sm" onClick={() => onOpen(state)} data-start-open="">
              {START_DIALOG.open}
            </Button>
          ) : null}
          {asked ? (
            <Button size="sm" disabled={busy || !armed} onClick={start} data-start-go="">
              {stopping ? (busy ? START_DIALOG.stopping : START_DIALOG.stop) : busy ? (offer.step ? START_DIALOG.making : 'Starting…') : `${START_DIALOG.start} ${agent.name}`}
            </Button>
          ) : null}
        </ModalFooter>
      </ModalContent>
    </Dialog>
  )
}

/** The focus, as the dialog opens: the text or the first cube, and never so that who asks and where it works scroll away above it. */
function onText(event: Event): void {
  const dialog = event.currentTarget as HTMLElement | null
  const first = dialog?.querySelector<HTMLElement>('[data-agent-pick] [role="radio"][tabindex="0"]') ?? dialog?.querySelector<HTMLElement>('[data-start-brief]')
  if (!first) return
  event.preventDefault()
  first.focus({ preventScroll: true })
}

/** How far it got, always in view over the buttons; said to a reader as it changes, and focused once Start, which had the focus, is gone. */
function Outcome({ state, had }: { state: StartState; had: boolean }) {
  const line = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!had) line.current?.focus()
  }, [])
  return (
    <div ref={line} tabIndex={-1} role="status" data-start-state={state.phase} className="bg-muted/40 max-h-32 shrink-0 overflow-y-auto border-t px-4 py-2 text-sm [overflow-wrap:anywhere] outline-hidden sm:px-5">
      {had ? <p className="text-muted-foreground mb-1 text-xs">{START_DIALOG.had}</p> : null}
      <p>{startSaid(state)}</p>
    </div>
  )
}

function NoAgent({ update }: { update: StartOffer['update'] }) {
  return (
    <p className="text-sm" data-start-none="">
      {update.length ? `${update.map((one) => one.name).join(', ')} on this kehikko cannot start work in this version. Update it, then ask again.` : START_SAYS.noAgent}
    </p>
  )
}

/** The way out when nobody can: the update an agent here needs, or the modules list. */
function AddAgent({ update, onGo }: { update: StartOffer['update']; onGo(): void }) {
  const first = update[0]
  return (
    <Button
      size="sm"
      data-start-add=""
      onClick={() => {
        onGo()
        if (first) openUpdates(first.module)
        else openModuleList()
      }}
    >
      {first ? `Update ${first.name}` : START_DIALOG.add}
    </Button>
  )
}

const row = (name: string, what: ReactNode, more?: ReactNode) => (
  <div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:gap-3" data-start-row={name.toLowerCase()}>
    <dt className="text-muted-foreground shrink-0 text-xs sm:w-20 sm:pt-0.5">{name}</dt>
    <dd className="min-w-0 text-sm [overflow-wrap:anywhere]">
      {what}
      {more ? <span className="text-muted-foreground mt-0.5 block text-xs leading-relaxed">{more}</span> : null}
    </dd>
  </div>
)

/** Who asks, who would do it, where it works and where it is kept. */
function About({ offer, agent, kept }: { offer: StartOffer; agent: { module: string; name: string } | null; kept: string }) {
  return (
    <dl className="flex flex-col gap-2">
      {row('Asks', offer.from.name)}
      {agent ? row('Agent', agent.name) : null}
      {offer.step ? (
        <StepRows step={offer.step} agent={agent} at={offer.at?.name ?? null} />
      ) : (
        <>
          {row('Works in', <span className="font-mono text-xs break-all">{offer.folder}</span>, offer.runs)}
          {row('Kept', kept)}
        </>
      )}
      {row('Title', <span className="font-medium">{offer.title}</span>)}
    </dl>
  )
}

/**
 * A start for a step: the space of its own it works in, under the step's, and that space's worktree — its folder,
 * branch, what it starts from and how old that is — as they are, or as Start would make them. Nothing is made by
 * opening the dialog. Every word of the repository's is drawn as text.
 */
function StepRows({ step, agent, at }: { step: StepOffer; agent: { module: string; name: string } | null; at: string | null }) {
  const { checkout } = step
  const where = STEP_SAYS.space(step.space.names, step.space.there)
  const lines = (said: readonly string[]) => (said.length ? said.map((one) => <span key={one} className="block">{one}</span>) : null)
  return (
    <>
      {row('Step', step.title)}
      {row('Space', where, step.space.there ? 'A space of its own under the step’s, made by an earlier start on this step.' : 'A space of its own under the step’s: another piece of work never shares a space’s worktree.')}
      {checkout.outcome === 'found' || checkout.outcome === 'none' ? (
        row(
          'Worktree',
          <span className="font-mono text-xs break-all" data-start-folder="">
            {checkout.folder}
          </span>,
          <>
            <span className="block" data-start-branch="">
              {`On the branch ${checkout.branch}.`}
            </span>
            {checkout.outcome === 'none' ? (
              <span className="block" data-start-base="">
                {baseSaid(checkout.base, Date.now())}
              </span>
            ) : (
              <span className="block">{checkout.ready ? (checkout.changed ? `It is there already, with ${checkout.changed === 1 ? 'a file' : `${checkout.changed} files`} changed and not committed, and is used as it is.` : 'It is there already, and is used as it is.') : checkout.why}</span>
            )}
            {lines(checkout.notes)}
          </>,
        )
      ) : (
        row('Worktree', checkout.outcome === 'no-git' ? 'None' : 'None can be had', checkout.why)
      )}
      {row('Works in', stepRunsSaid(step, agent))}
      {row('Kept', `${at ? `On ${at}, in` : 'In'} ${step.space.names.join(' › ')}.`)}
    </>
  )
}

/** The whole brief, as plain text: nothing in it is markup, a link or a control. */
function Brief({ offer }: { offer: StartOffer }) {
  return (
    <section className="flex min-w-0 flex-col gap-1.5" aria-labelledby="start-brief-name">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h4 id="start-brief-name" className="text-sm font-medium">
          {START_DIALOG.brief}
        </h4>
        <span className="text-muted-foreground text-xs tabular-nums" data-start-size="">
          {sizeSaid(offer.brief)}
        </span>
      </div>
      <p className="text-muted-foreground text-xs">{offer.op === 'stop' ? START_DIALOG.stopExact : START_DIALOG.exact}</p>
      <div
        tabIndex={0}
        role="group"
        dir="ltr"
        aria-labelledby="start-brief-name"
        data-start-brief=""
        className="bg-muted/40 focus-visible:ring-ring min-w-0 rounded-md border px-3 py-2 font-mono text-xs leading-relaxed [overflow-wrap:anywhere] whitespace-pre-wrap focus-visible:ring-2 focus-visible:outline-hidden"
      >
        {offer.brief}
      </div>
    </section>
  )
}
