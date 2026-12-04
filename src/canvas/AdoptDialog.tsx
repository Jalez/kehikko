import { useEffect, useMemo, useRef, useState } from 'react'
import type { SpaceNode } from 'kehikot-module-protocol'

import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { ADOPT_SAID, conversationRows, dialogPlan, taskSaid, TASK_AGENT_SAID, type AdoptTask } from '@/shared/adoption.ts'
import { fetchAdoption, postAdopt, postRunStart, postRunStop, type AdoptionRead, type StandingAt } from '@/host/adoptClient.ts'
import { postKehikkoSettings } from '@/host/kehikkoSettingsClient.ts'
import { AgentPick } from './AgentPick.tsx'
import { FramedView, type FramedLanding, type FramedViewProps } from './FramedView.tsx'

/**
 * Adopting a tracker item no space names, with the agent of the kehikko the person is on (protocol
 * 2.88.0, 2.91.0): its primary agent, or its only agent module (`taskAgentFor`). Opening it starts a NEW
 * session of that agent with a short prompt naming the item, filed where the person stands
 * (`postTask`), and the dialog STAYS: it says which agent has it and where its conversation is kept,
 * shows that conversation in the agent module's own page (`agent.tasks`'s `view`), and, when the agent
 * has proposed a space (`propose_adoption`), the one press that adopts into it. Every failure is said
 * here in words, with another try and the picker.
 *
 * It closes when the person closes it, or when the item is adopted — nothing else. (It once closed the
 * moment the module accepted the task, which since protocol 2.99.0 is at once: it flashed, and the
 * person saw nothing happen.) Closing it stops nothing: the host keeps the adoption run
 * (`src/shared/adoptRuns.ts`), its card stays (`AdoptCard.tsx`), and Adopt opens it again as it stands.
 * "Cancel adoption" is the one press that stops it (`postRunStop`): nothing of it is adopted, and its
 * conversation is told to stop. Several items at once are `AdoptManyDialog.tsx`. Nothing on the canvas is moved, lit or focused unless the person asks to be shown
 * the agent's container (`onShow`).
 *
 * With two or more agent modules that can and none primary, the dialog asks first, with the cubes of
 * the primary dialog, and the one chosen is made the kehikko's primary agent unless the person says not
 * to. With none, the picker alone, with the host's suggestion chosen (`dialogPlan`).
 */

/** The page of an agent module as this page frames it: the address of its entry, and what its frame may do. */
export interface AgentFrame {
  /** The module's entry, where this page frames it. */
  entry: string
  storage: boolean
  /** The frame's address for a page of it (`framedAddress`), in the theme drawn now. */
  themed(address: string): string
  /**
   * 2.121.0: the module as registered and what greets its view — so the view is a real protocol conversation, as in
   * the Map's side panel (`FramedView`). Absent: framed from its address alone, with no greeting.
   */
  greeted?: Pick<FramedViewProps, 'framed' | 'context' | 'canvas'>
  /** The landing for this conversation's question, when it waits for the person now: captured at the call. */
  landing?(session: string): FramedLanding | null
}

export interface AdoptDialogProps {
  project: number
  item: { module: string; id: string }
  /** The kehikko the person is on, when the item is in the open project; the project's own otherwise. */
  kehikko: string | null
  /** Where the person stands in it: the place the agent's conversation is filed at. */
  from?: StandingAt
  /** Moves when the host's record did: what the agent came to and proposed is read again then, never on a clock. */
  news?: string | number
  /** For tests: how the choice is made the kehikko's primary. */
  makePrimary?(kehikko: number, module: string): Promise<unknown>
  /** How to frame an agent module's page; null while it is not answering. */
  frameOf?(module: string): AgentFrame | null
  /** The person asked to see the agent's container: shown, and the dialog closed. Absent where it cannot be shown. */
  onShow?(module: string): void
  onClose(said: string | null): void
}

/** The item's adoption as the host tells it, and the agent's conversation about it, started once. */
function useAdoption({ project, item, kehikko, from, news }: Pick<AdoptDialogProps, 'project' | 'item' | 'kehikko' | 'from' | 'news'>) {
  const [read, setRead] = useState<AdoptionRead | null>(null)
  const [task, setTask] = useState<AdoptTask | null>(null)
  /** Whether the person is asked which agent: two or more can and none is primary. */
  const [asking, setAsking] = useState(false)
  const begun = useRef(false)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const start = (agent: { module: string; name: string }) => {
    setAsking(false)
    setTask({ ...agent, phase: 'starting', view: null, why: '', where: null })
    void postRunStart(project, [item.id], kehikko, agent, from).then(({ task: one }) => {
      /* The report that it started may have been read before this answer to the start. */
      if (live.current) setTask((was) => (was?.phase === 'started' && one.phase === 'starting' ? was : one))
    })
  }
  useEffect(() => {
    let current = true
    void fetchAdoption(project, item, kehikko, { fresh: true }).then((got) => {
      if (!current) return
      /* A reread that failed leaves what is shown as it was. */
      if (got.outcome === 'ok' || !begun.current) setRead(got)
      if (got.task) setTask(got.task)
      if (begun.current) return
      begun.current = true
      if (got.task || got.proposal) return
      if (got.agent) start(got.agent)
      else if ((got.taskAgents?.length ?? 0) > 1) setAsking(true)
    })
    return () => {
      current = false
    }
  }, [project, item.module, item.id, kehikko, news])
  return { read, task, asking, setAsking, start }
}

/** Every space of the project at any depth as one list: the tree the host sent, or the epics and their parts from an older one. */
export function spaceRows(read: AdoptionRead | null): { ids: string[]; said: string }[] {
  const tree: readonly SpaceNode[] =
    read?.spaces ?? (read?.epics ?? []).map((one) => ({ id: one.epic, name: one.title, children: one.parts.map((part) => ({ id: part.id, name: part.name, children: [] })) }))
  const out: { ids: string[]; said: string }[] = []
  const walk = (nodes: readonly SpaceNode[], above: string[], names: string[]) => {
    for (const node of nodes) {
      const ids = [...above, node.id]
      out.push({ ids, said: [...names, node.name || node.id].join(' › ') })
      walk(node.children, ids, [...names, node.name || node.id])
    }
  }
  walk(tree, [], [])
  return out
}

/** The space the picker starts on: the host's suggestion, or the first. */
function firstSpace(read: AdoptionRead): string[] {
  if (read.suggested) return read.suggested.space ? [...read.suggested.space] : [read.suggested.epic]
  return read.epics[0] ? [read.epics[0].epic] : []
}

export function AdoptDialog(props: AdoptDialogProps) {
  const { project, item, kehikko, makePrimary = (id, module) => postKehikkoSettings(id, { primary: module }), frameOf, onShow, onClose } = props
  const { read, task, asking, setAsking, start } = useAdoption(props)
  const [choosing, setChoosing] = useState(false)
  const [picked, setPicked] = useState<{ space: string[]; parts: string[] } | null>(null)
  const [agent, setAgent] = useState<string | null>(null)
  const [primary, setPrimary] = useState(true)
  const [busy, setBusy] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)

  const plan = useMemo(() => (read ? dialogPlan(read) : null), [read])
  const proposed = read?.proposal ? (plan?.confirm ?? null) : null
  const working = task !== null && task.phase !== 'failed'
  const picking = read !== null && !asking && (choosing || (!working && (plan?.mode === 'picker' || task?.phase === 'failed')))
  const choice = picked ?? { space: read ? firstSpace(read) : [], parts: [] }
  const agents = read?.taskAgents ?? []
  const askedAgent = agent ?? agents[0]?.module ?? null
  /* Only an agent ON the kehikko can be its primary. */
  const canBePrimary = read?.at && read.placed !== false ? read.at.id : null

  /** Run one act, said here when it fails. */
  const act = async (run: () => Promise<string | null>) => {
    setBusy(true)
    setTrouble(null)
    const why = await run().catch((error: unknown) => (error instanceof Error ? error.message : String(error)))
    setBusy(false)
    if (why) setTrouble(why)
  }
  const chooseAgent = () =>
    act(async () => {
      const one = agents.find((each) => each.module === askedAgent)
      if (!one) return null
      if (primary && canBePrimary !== null) await makePrimary(canBePrimary, one.module)
      start(one)
      return null
    })
  const adopt = (epic: string, parts: readonly string[], also: readonly string[] = [], into: readonly string[] | null = null) =>
    act(async () => {
      const got = await postAdopt(project, item, epic, parts, kehikko, null, also, into)
      if (got.outcome !== 'adopted') return got.why || 'It was not adopted.'
      onClose(got.said)
      return null
    })

  /* The one press that goes on from here: the agent chosen, the person's own space, or the proposal. */
  const confirm = ((): { kind: string; label: string; ready: boolean; run: () => Promise<void> } | null => {
    if (asking) return { kind: 'agent', label: TASK_AGENT_SAID.confirm, ready: askedAgent !== null, run: chooseAgent }
    if (picking) {
      const [epic] = choice.space
      const said = spaceRows(read).find((row) => row.ids.join('/') === choice.space.join('/'))?.said ?? epic
      return { kind: 'picker', label: epic ? `Adopt into ${said}` : 'Adopt', ready: epic !== undefined, run: () => adopt(epic!, choice.parts, [], choice.space.length > 1 ? choice.space : null) }
    }
    return proposed ? { kind: 'proposal', label: proposed.label, ready: true, run: () => adopt(proposed.epic, proposed.parts, proposed.conversations) } : null
  })()

  return (
    <Dialog open onOpenChange={(open) => !open && onClose(null)}>
      <ModalContent data-adopt-dialog="" className="sm:max-w-3xl">
        <ModalHeader
          title={read?.item ? `Adopt ${read.item.ref}` : 'Adopt into a space'}
          titleClassName="text-base"
          description={read?.item ? `${read.item.title} · ${read.item.host}/${read.item.repo}` : 'Reading the item…'}
          descriptionClassName="text-sm"
        />
        <ModalBody>
          {asking && read ? (
            <div data-adopt-choose="">
              <AgentPick
                id="adopt-primary"
                agents={agents}
                title={TASK_AGENT_SAID.title}
                label="Agents that can find its space"
                picked={askedAgent}
                onPick={setAgent}
                primary={canBePrimary === null ? null : primary}
                onPrimary={setPrimary}
              />
            </div>
          ) : null}
          {read && !asking ? (
            <Standing read={read} task={task} label={proposed?.label ?? null} frame={task && !picking ? (frameOf?.(task.module) ?? null) : null} picking={picking} onShow={onShow} />
          ) : null}
          {read && picking ? <SpacePick read={read} choice={choice} onChoice={setPicked} /> : null}
          {trouble ? (
            <p className="text-destructive mt-2 text-sm" data-adopt-said="">
              {trouble}
            </p>
          ) : null}
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" size="sm" onClick={() => onClose(null)}>
            {working ? 'Close' : 'Cancel'}
          </Button>
          {/* The live run that holds the item, when the host says one does, is what it stops. */}
          <CancelAdoption project={project} run={read?.run} live={working} busy={busy} act={act} onStopped={() => onClose(null)} />
          <OtherWays
            busy={busy}
            failed={task?.phase === 'failed' && task.module !== '' ? () => start({ module: task.module, name: task.name || task.module }) : null}
            other={asking || working || read?.proposal ? () => (asking ? setAsking(false) : setChoosing((was) => !was)) : null}
            label={choosing && !asking ? `Back to ${task?.name || 'what is proposed'}` : ADOPT_SAID.self}
          />
          {confirm ? (
            <Button size="sm" disabled={busy || !confirm.ready} onClick={() => void confirm.run()} data-adopt-confirm={confirm.kind}>
              {confirm.label}
            </Button>
          ) : null}
        </ModalFooter>
      </ModalContent>
    </Dialog>
  )
}

/** Stop a run; closed when it stopped, else why not. */
export async function stopRun(project: number, run: number, closed: () => void): Promise<string | null> {
  const got = await postRunStop(project, run)
  if (got.outcome !== 'stopped') return got.why || 'It was not stopped.'
  closed()
  return null
}

/** "Cancel adoption": the one press that stops a live run. Close only closes. Nothing while no live run holds it. */
export function CancelAdoption(props: { project: number; run: number | null | undefined; live: boolean; busy: boolean; act(go: () => Promise<string | null>): Promise<void>; onStopped(): void }) {
  const { project, run, live, busy, act, onStopped } = props
  if (run == null || !live) return null
  return (
    <Button variant="outline" size="sm" disabled={busy} data-adopt-stop="" onClick={() => void act(() => stopRun(project, run, onStopped))}>
      {ADOPT_SAID.cancel}
    </Button>
  )
}

/** Another try after a failure, and the person's own choice instead of the agent's (or back to it). */
function OtherWays({ busy, failed, other, label }: { busy: boolean; failed: (() => void) | null; other: (() => void) | null; label: string }) {
  return (
    <>
      {failed ? (
        <Button variant="outline" size="sm" disabled={busy} onClick={failed} data-adopt-again="">
          {ADOPT_SAID.again}
        </Button>
      ) : null}
      {other ? (
        <Button variant="outline" size="sm" disabled={busy} onClick={other} data-adopt-self="">
          {label}
        </Button>
      ) : null}
    </>
  )
}

/** What is known so far: why nothing can be offered, who has the item, what it proposes, and its conversation. */
function Standing({
  read,
  task,
  label,
  frame,
  picking,
  onShow,
}: {
  read: AdoptionRead
  task: AdoptTask | null
  /** The proposal's one press, in words; null when it names a space the project does not have. */
  label: string | null
  frame: AgentFrame | null
  picking: boolean
  onShow?: (module: string) => void
}) {
  return (
    <>
      {read.outcome !== 'ok' ? (
        <p className="text-sm" data-adopt-trouble="">
          {read.why}
        </p>
      ) : null}
      {task ? <AgentLine task={task} proposed={Boolean(read.proposal)} onShow={onShow} /> : null}
      {read.proposal ? <Proposed proposal={read.proposal} label={label} /> : null}
      {read.conversations.length ? <ConversationList read={read} /> : null}
      {task?.phase === 'started' && !picking ? <AgentView task={task} frame={frame} item={read.item?.ref ?? 'the item'} /> : null}
    </>
  )
}

/** Which agent has it, and how far it got; failed, why. */
function AgentLine({ task, proposed, onShow }: { task: AdoptTask; proposed: boolean; onShow?: (module: string) => void }) {
  const said = task.phase === 'started' && proposed ? `${task.name} worked it out${task.where ? ` in a conversation kept on ${task.where}` : ''}.` : taskSaid(task)
  return (
    <div className="mb-3 flex items-start justify-between gap-3" data-adopt-task={task.phase} data-adopt-agent={task.module} role="status">
      <p className={task.phase === 'failed' ? 'text-sm' : 'text-muted-foreground text-sm'}>{said}</p>
      {task.phase === 'started' && onShow ? (
        <Button variant="link" size="sm" className="h-auto shrink-0 p-0 text-xs" onClick={() => onShow(task.module)} data-adopt-show="">
          {ADOPT_SAID.show}
        </Button>
      ) : null}
    </div>
  )
}

/** The agent's proposal: the space, and why, as it said. */
function Proposed({ proposal, label }: { proposal: NonNullable<AdoptionRead['proposal']>; label: string | null }) {
  return (
    <div className="bg-muted/40 mb-3 rounded-md border px-3 py-2 text-sm" data-adopt-proposal={proposal.epic}>
      <p className="font-medium">{label ?? `This project has no space ${proposal.epic} now.`}</p>
      <p className="text-muted-foreground mt-1 text-xs leading-relaxed">{proposal.why}</p>
    </div>
  )
}

/**
 * The agent's conversation, in its module's own page (`agent.tasks`'s `view`): greeted as a protocol conversation
 * where the page knows the module (`greeted`, protocol 2.121.0), landing on its question when one waits; else drawn
 * from its address alone. A module not answering yet says so.
 */
export function AgentView({ task, frame, item }: { task: AdoptTask; frame: AgentFrame | null; item: string }) {
  const src = useMemo(() => {
    if (!task.view || !frame) return null
    const entry = new URL(frame.entry)
    const view = new URL(task.view, entry)
    /* On the module's own origin, at its own page; a stable address keeps its entry's path. */
    return view.origin === entry.origin ? frame.themed(view.toString()) : null
  }, [task.view, frame?.entry])
  /* Go to it inside the dialog (protocol 2.121.0): a question this conversation asks the person now is landed on in
     this view, and only the entries captured as it is framed are put away. Asked once, as the frame is made. */
  const [land] = useState(() => (task.session && frame?.landing ? frame.landing(task.session) : null))
  if (!src) {
    return task.view ? (
      <p className="text-muted-foreground mb-3 text-xs" data-adopt-view="waiting">
        {task.name} is not answering, so its conversation cannot be shown here.
      </p>
    ) : null
  }
  const title = `${task.name}: placing ${item}`
  if (frame!.greeted) {
    return <FramedView {...frame!.greeted} src={src} title={title} land={land} className="bg-card mb-3 h-80 w-full rounded-md border" marks={{ 'data-adopt-view': '' }} />
  }
  return (
    <iframe
      title={title}
      src={src}
      sandbox={frame!.storage ? 'allow-scripts allow-forms allow-popups allow-same-origin' : 'allow-scripts allow-forms allow-popups'}
      className="bg-card mb-3 h-80 w-full rounded-md border"
      data-adopt-view=""
    />
  )
}

/** The person's own choice: a space at any depth, and of a top-level one the spaces in it. */
function SpacePick({ read, choice, onChoice }: { read: AdoptionRead; choice: { space: string[]; parts: string[] }; onChoice(next: { space: string[]; parts: string[] }): void }) {
  const rows = useMemo(() => spaceRows(read), [read])
  const epic = read.epics.find((one) => one.epic === choice.space[0]) ?? null
  if (!rows.length) {
    return (
      <p className="text-muted-foreground text-sm" data-adopt-picker="empty">
        This project has no spaces yet. Make one first, then adopt it here.
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-3" data-adopt-picker="">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="adopt-epic">Space</Label>
        <NativeSelect id="adopt-epic" value={choice.space.join('/')} onChange={(event) => onChoice({ space: event.target.value.split('/').filter(Boolean), parts: [] })}>
          {rows.map((row) => (
            <NativeSelectOption key={row.ids.join('/')} value={row.ids.join('/')}>
              {row.said}
              {row.ids.length === 1 && read.suggested?.epic === row.ids[0] ? ' (suggested)' : ''}
            </NativeSelectOption>
          ))}
        </NativeSelect>
        {read.suggested && read.suggested.epic === choice.space[0] ? <p className="text-muted-foreground text-xs">Suggested: {read.suggested.why}.</p> : null}
      </div>
      {choice.space.length === 1 && epic?.parts.length ? (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 text-sm font-medium">Spaces in it</legend>
          {epic.parts.map((part) => (
            <div key={part.id} className="flex items-center gap-2">
              <Checkbox
                id={`adopt-part-${part.id}`}
                checked={choice.parts.includes(part.id)}
                onCheckedChange={(on) => onChoice({ space: choice.space, parts: on ? [...choice.parts, part.id] : choice.parts.filter((one) => one !== part.id) })}
              />
              <Label htmlFor={`adopt-part-${part.id}`} className="text-sm font-normal">
                {part.name}
              </Label>
            </div>
          ))}
        </fieldset>
      ) : null}
    </div>
  )
}

/** The conversations that worked on the item: the confident ones, and the rest folded (`conversationRows`). */
function ConversationList({ read }: { read: AdoptionRead }) {
  const [open, setOpen] = useState(false)
  const rows = conversationRows(read.conversations, read.proposal?.conversations ?? [])
  const line = (one: AdoptionRead['conversations'][number]) => (
    <li key={`${one.module}:${one.session}`} data-comes={one.comes ? '' : undefined} data-adopt-match={one.match}>
      {one.title || 'Untitled'} ({one.program}) — {one.reason}
      {one.placed ? ` · filed under ${one.placed}, stays there` : one.comes ? ' · comes along' : ''}
    </li>
  )
  return (
    <div className="text-muted-foreground mb-3 text-xs" data-adopt-conversations="">
      {rows.shown.length ? <ul className="flex flex-col gap-1">{rows.shown.map(line)}</ul> : null}
      {rows.foldedSaid ? (
        <>
          <button type="button" className="hover:text-foreground mt-1 underline-offset-2 hover:underline" aria-expanded={open} onClick={() => setOpen((was) => !was)} data-adopt-more="">
            {open ? '▾' : '▸'} {rows.foldedSaid}
          </button>
          {open ? <ul className="mt-1 flex flex-col gap-1 pl-3" data-adopt-folded="">{rows.folded.map(line)}</ul> : null}
        </>
      ) : null}
    </div>
  )
}
