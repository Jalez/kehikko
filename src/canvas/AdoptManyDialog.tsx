import { useEffect, useMemo, useRef, useState } from 'react'
import { epicPartsOf } from 'kehikot-module-protocol'

import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { ADOPT_SAID, TASK_AGENT_SAID, type AdoptTask } from '@/shared/adoption.ts'
import { allSettled, confirmable, runLive, type AdoptRunView, type RunItemView } from '@/shared/adoptRuns.ts'
import { fetchAdoption, fetchRun, postAdopt, postRunOut, postRunStart, postUndo, type AdoptionRead, type StandingAt } from '@/host/adoptClient.ts'
import { postKehikkoSettings } from '@/host/kehikkoSettingsClient.ts'
import { AgentView, CancelAdoption, spaceRows, type AgentFrame } from './AdoptDialog.tsx'
import { AgentPick } from './AgentPick.tsx'

/**
 * Adopting SEVERAL tracker items with ONE agent conversation (an adoption run, `src/shared/adoptRuns.ts`):
 * the Inbox's one row of items waiting to be adopted, its Adopt… pressed. The kehikko's agent is started
 * once for all of them (`postRunStart`), proposes a space for each and may put related ones in one space.
 * The person confirms per item or all as proposed, takes an item out, or chooses a space for one
 * themselves. One item alone is `AdoptDialog.tsx`, as before.
 *
 * Everything drawn is the server's run record (`fetchRun`), read again when the host's record moves
 * (`news`), never on a clock and never kept only here: closing this dialog stops nothing (its card stays,
 * `AdoptCard.tsx`), and opening it again — after a reload or a restart too — shows the run as it stands.
 * "Cancel adoption" stops it (`postRunStop`); Close and Escape only close.
 *
 * Every title, ref and reason is text: drawn as text, never as markup or a link.
 */

type Key = { module: string; id: string }

export interface AdoptManyDialogProps {
  project: number
  /** The items waiting, newest first, as the Inbox lists them. */
  items: readonly Key[]
  /** The run to show, when one is opened from its card. */
  run?: number | null
  kehikko: string | null
  from?: StandingAt
  news?: string | number
  makePrimary?(kehikko: number, module: string): Promise<unknown>
  frameOf?(module: string): AgentFrame | null
  onClose(said: string | null): void
}

/** The items' reads and the run, as the host says them; the run started once, when there is an agent to start. */
function useMany({ project, items, run: given, kehikko, from, news }: Pick<AdoptManyDialogProps, 'project' | 'items' | 'run' | 'kehikko' | 'from' | 'news'>) {
  const [reads, setReads] = useState<ReadonlyMap<string, AdoptionRead>>(new Map())
  const [runId, setRunId] = useState<number | null>(given ?? null)
  const [run, setRun] = useState<AdoptRunView | null>(null)
  const [task, setTask] = useState<AdoptTask | null>(null)
  const [asking, setAsking] = useState(false)
  const begun = useRef(given != null)
  const ids = items.map((one) => one.id).join('\u0000')
  const start = (agent: { module: string; name: string }, which: readonly string[]) => {
    setAsking(false)
    setTask({ ...agent, phase: 'starting', view: null, why: '', where: null })
    void postRunStart(project, which, kehikko, agent, from).then((got) => {
      setTask(got.task)
      if (got.run) {
        setRunId(got.run.id)
        setRun(got.run)
      }
    })
  }
  useEffect(() => {
    let current = true
    void Promise.all(items.map((one) => fetchAdoption(project, one, kehikko, { fresh: true }).then((got) => [one.id, got] as const))).then((all) => {
      if (!current) return
      setReads((was) => {
        const next = new Map(was)
        /* A reread that failed leaves what is shown as it was. */
        for (const [id, got] of all) if (got.outcome === 'ok' || !next.has(id)) next.set(id, got)
        return next
      })
      if (begun.current) return
      begun.current = true
      /* One of them is in an adoption already: that one is opened, never a second started for it. */
      const held = all.find(([, got]) => typeof got.run === 'number')?.[1].run ?? null
      if (held !== null) return setRunId(held)
      const first = all[0]?.[1]
      if (first?.agent) start(first.agent, all.filter(([, got]) => got.outcome === 'ok').map(([id]) => id))
      else if ((first?.taskAgents?.length ?? 0) > 1) setAsking(true)
    })
    return () => {
      current = false
    }
  }, [project, ids, kehikko, news])
  useEffect(() => {
    if (runId === null) return
    let current = true
    void fetchRun(project, runId).then((got) => {
      if (current && got) setRun(got)
    })
    return () => {
      current = false
    }
  }, [project, runId, news])
  return { reads, run, runId, task, asking, setAsking, start }
}

/** The run's conversation as `AgentView` follows it. */
const taskOf = (run: AdoptRunView): AdoptTask => ({
  module: run.agent.module,
  name: run.agent.name,
  phase: run.phase === 'working' ? 'started' : run.phase === 'starting' ? 'starting' : 'failed',
  view: run.view,
  why: run.why,
  where: run.where,
  /* The id its items name (its own once reported, the last of `sessions`): where the framed view lands on a question. */
  ...(run.sessions?.length ? { session: run.sessions[run.sessions.length - 1]! } : {}),
})

/** The agent's line: who has the items, where, and what it asks of the person now. */
function runSaid(run: AdoptRunView | null, task: AdoptTask | null, count: number): string {
  if (run) {
    const name = run.agent.name || run.agent.module
    if (run.phase === 'failed') return run.why || `${name} could not start. Nothing was adopted.`
    if (run.phase === 'stopped') return `Stopped. ${run.why}`.trim()
    if (run.phase === 'done') return 'Every item is decided.'
    if (run.phase === 'starting') return `Starting ${name} for ${count} items…`
    return `${name} is working on ${count} items in one conversation${run.where ? `, kept on ${run.where}` : ''}. It proposes a space for each here, and nothing is adopted until you confirm it.`
  }
  if (task?.phase === 'failed') return task.why
  if (task) return `Starting ${task.name}…`
  return ''
}

/** What is listed: the run's items when there is one, else the items waiting, as read (less those taken out here). */
function listedOf(run: AdoptRunView | null, items: readonly Key[], reads: ReadonlyMap<string, AdoptionRead>, left: ReadonlySet<string>): RunItemView[] {
  if (run) return run.items
  return items.flatMap((one) => {
    const read = reads.get(one.id)
    if (!read?.item || left.has(one.id)) return []
    return [{ id: one.id, ref: read.item.ref, title: read.item.title, state: 'waiting' as const, proposal: null, said: '' }]
  })
}

/** The person's acts in the dialog, each said here when it fails; closed when nothing is left to decide. */
function useManyActs({ project, items, kehikko, runId, onClose }: { project: number; items: readonly Key[]; kehikko: string | null; runId: number | null; onClose(said: string | null): void }) {
  const [busy, setBusy] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)
  /* Taken out before any run holds them (no agent): left out here alone. */
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set())
  const act = async (go: () => Promise<string | null>) => {
    setBusy(true)
    setTrouble(null)
    const why = await go().catch((error: unknown) => (error instanceof Error ? error.message : String(error)))
    setBusy(false)
    if (why) setTrouble(why)
  }
  const keyOf = (id: string): Key => ({ module: items.find((one) => one.id === id)?.module ?? items[0]!.module, id })
  /** One item into a space: an epic and its parts (the agent's proposal), or a path at any depth (the person's own choice). */
  const adoptOne = async (id: string, epic: string, parts: readonly string[], conversations: readonly string[], space: readonly string[] | null): Promise<string | null> => {
    const got = await postAdopt(project, keyOf(id), epic, parts, kehikko, null, conversations, space)
    return got.outcome === 'adopted' ? null : got.why || 'It was not adopted.'
  }
  const asProposed = (one: RunItemView) => adoptOne(one.id, one.proposal!.epic, one.proposal!.parts, one.proposal!.conversations, null)
  /** After the person's act: closed when nothing is left to decide. */
  const after = async (why: string | null): Promise<string | null> => {
    if (why) return why
    const now = runId === null ? null : await fetchRun(project, runId)
    if (now && allSettled(now.items)) onClose(null)
    return null
  }
  return {
    busy,
    trouble,
    left,
    act,
    confirmOne: (one: RunItemView) => act(async () => after(await asProposed(one))),
    confirmAll: (ready: readonly RunItemView[]) =>
      act(async () => {
        for (const one of ready) {
          const why = await asProposed(one)
          if (why) return `${one.ref}: ${why}`
        }
        return after(null)
      }),
    takeOut: (one: RunItemView) =>
      act(async () => {
        if (runId === null) {
          setLeft((was) => new Set(was).add(one.id))
          return null
        }
        const got = await postRunOut(project, runId, one.id)
        return after(got.outcome === 'done' ? null : got.why || 'It was not taken out.')
      }),
    adoptOwn: (one: RunItemView, path: string) =>
      act(async () => {
        const space = path.split('/').filter(Boolean)
        if (!space[0]) return 'Choose a space first.'
        return after(await adoptOne(one.id, space[0], epicPartsOf(space).parts, [], space.length > 1 ? space : null))
      }),
    undoOne: (one: RunItemView) => act(async () => ((await postUndo(project, keyOf(one.id))).outcome === 'done' ? null : 'It was not undone.')),
  }
}

export function AdoptManyDialog(props: AdoptManyDialogProps) {
  const { project, items, kehikko, makePrimary = (id, module) => postKehikkoSettings(id, { primary: module }), frameOf, onClose } = props
  const { reads, run, runId, task, asking, start } = useMany(props)
  const acts = useManyActs({ project, items, kehikko, runId, onClose })
  const [own, setOwn] = useState<ReadonlyMap<string, string>>(new Map())
  const [agent, setAgent] = useState<string | null>(null)
  const [primary, setPrimary] = useState(true)

  const first = reads.get(items[0]?.id ?? '') ?? null
  const rows = useMemo(() => spaceRows(first), [first])
  const live = run !== null && runLive(run.phase)
  const agents = first?.taskAgents ?? []
  const askedAgent = agent ?? agents[0]?.module ?? null
  const canBePrimary = first?.at && first.placed !== false ? first.at.id : null
  const listed = listedOf(run, items, reads, acts.left)
  const ready = run ? confirmable(run) : []
  const chooseAgent = () =>
    acts.act(async () => {
      const one = agents.find((each) => each.module === askedAgent)
      if (!one) return null
      if (primary && canBePrimary !== null) await makePrimary(canBePrimary, one.module)
      start(
        one,
        items.map((each) => each.id).filter((id) => !acts.left.has(id)),
      )
      return null
    })
  const shownTask = run ? taskOf(run) : task
  const said = runSaid(run, task, listed.filter((one) => one.state !== 'out').length)

  return (
    <Dialog open onOpenChange={(open) => !open && onClose(null)}>
      <ModalContent data-adopt-dialog="" data-adopt-many="" className="sm:max-w-3xl">
        <ModalHeader title={`Adopt ${listed.length} tracker items`} titleClassName="text-base" description={said || 'Reading the items…'} descriptionClassName="text-sm" />
        <ModalBody>
          {asking && first ? (
            <div data-adopt-choose="">
              <AgentPick
                id="adopt-many-primary"
                agents={agents}
                title={TASK_AGENT_SAID.title}
                label="Agents that can find their spaces"
                picked={askedAgent}
                onPick={setAgent}
                primary={canBePrimary === null ? null : primary}
                onPrimary={setPrimary}
              />
            </div>
          ) : null}
          {run?.needs ? <NeedsYou name={run.agent.name} needs={run.needs} /> : null}
          <ul className="mb-3 flex flex-col divide-y rounded-md border" aria-label="Items to adopt" data-adopt-items="">
            {listed.map((one) => (
              <ItemRow
                key={one.id}
                one={one}
                rows={rows}
                busy={acts.busy}
                live={live || run === null}
                own={own.get(one.id) ?? ''}
                onOwn={(value) => setOwn((was) => new Map(was).set(one.id, value))}
                onConfirm={() => void acts.confirmOne(one)}
                onOut={() => void acts.takeOut(one)}
                onAdoptOwn={() => void acts.adoptOwn(one, own.get(one.id) ?? '')}
                onUndo={() => void acts.undoOne(one)}
                agentName={run?.agent.name ?? task?.name ?? null}
              />
            ))}
          </ul>
          {shownTask?.phase === 'started' && frameOf ? <AgentView task={shownTask} frame={frameOf(shownTask.module)} item={`${listed.length} items`} /> : null}
          {acts.trouble ? (
            <p className="text-destructive mt-2 text-sm" data-adopt-said="">
              {acts.trouble}
            </p>
          ) : null}
        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" size="sm" onClick={() => onClose(null)} data-adopt-close="">
            Close
          </Button>
          <CancelAdoption project={project} run={runId} live={live} busy={acts.busy} act={acts.act} onStopped={() => onClose(null)} />
          {asking ? (
            <Button size="sm" disabled={acts.busy || askedAgent === null} onClick={() => void chooseAgent()} data-adopt-confirm="agent">
              {TASK_AGENT_SAID.confirm}
            </Button>
          ) : (
            <Button size="sm" disabled={acts.busy || !ready.length || !live} onClick={() => void acts.confirmAll(ready)} data-adopt-all="">
              {ADOPT_SAID.all}
              {ready.length ? ` (${ready.length})` : ''}
            </Button>
          )}
        </ModalFooter>
      </ModalContent>
    </Dialog>
  )
}

/** What the conversation asks of the person now, in words with its mark: never colour alone. */
function NeedsYou({ name, needs }: { name: string; needs: string }) {
  return (
    <p className="mb-3 flex items-start gap-2 rounded-md border px-3 py-2 text-sm" role="status" data-adopt-needs="">
      <span aria-hidden className="font-semibold">
        ?
      </span>
      <span>
        <span className="font-medium">Needs you: </span>
        {name} asks: {needs} Answer it in its conversation below.
      </span>
    </p>
  )
}

/** One item: what it is, what became of it or is proposed, and the person's presses for it. */
function ItemRow({
  one,
  rows,
  busy,
  live,
  own,
  onOwn,
  onConfirm,
  onOut,
  onAdoptOwn,
  onUndo,
  agentName,
}: {
  one: RunItemView
  rows: { ids: string[]; said: string }[]
  busy: boolean
  live: boolean
  own: string
  onOwn(value: string): void
  onConfirm(): void
  onOut(): void
  onAdoptOwn(): void
  onUndo(): void
  agentName: string | null
}) {
  const open = live && (one.state === 'waiting' || one.state === 'proposed')
  const chosen = rows.find((row) => row.ids.join('/') === own)
  const status =
    one.state === 'adopted' ? (one.said || `Adopted${one.into ? ` into ${one.into}` : ''}.`)
    : one.state === 'out' ? 'Taken out: not adopted.'
    : one.proposal ? (one.proposal.real ? `Proposed: ${one.proposal.said}. ${one.proposal.why}` : `Proposed ${one.proposal.said}, which this project does not have now. ${one.proposal.why}`)
    : agentName && live ? `Waiting for ${agentName}…`
    : ''
  return (
    <li className="flex flex-col gap-1.5 px-3 py-2 text-sm" data-adopt-item={one.id} data-adopt-item-state={one.state}>
      <p className="min-w-0">
        <span className="font-medium">{one.ref}</span> <span className="text-muted-foreground">{one.title}</span>
      </p>
      {status ? (
        <p className="text-muted-foreground text-xs" data-adopt-item-said="">
          <span className="font-medium">{STATE_WORD[one.state]}</span> · {status}
        </p>
      ) : null}
      {open ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {one.state === 'proposed' && one.proposal?.real ? (
            <Button size="sm" className="h-7" disabled={busy} onClick={onConfirm} data-adopt-item-confirm="">
              Adopt into {one.proposal.said}
            </Button>
          ) : null}
          <NativeSelect aria-label={`Choose a space for ${one.ref}`} className="h-7 text-xs" value={own} onChange={(event) => onOwn(event.target.value)} data-adopt-own-pick="">
            <NativeSelectOption value="">{ADOPT_SAID.self}…</NativeSelectOption>
            {rows.map((row) => (
              <NativeSelectOption key={row.ids.join('/')} value={row.ids.join('/')}>
                {row.said}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {chosen ? (
            <Button size="sm" variant="secondary" className="h-7" disabled={busy} onClick={onAdoptOwn} data-adopt-own="">
              Adopt into {chosen.said}
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={onOut} aria-label={`${ADOPT_SAID.out} ${one.ref}`} data-adopt-out="">
            {ADOPT_SAID.out}
          </Button>
        </div>
      ) : null}
      {one.state === 'adopted' ? (
        <div>
          <Button size="sm" variant="ghost" className="h-7" disabled={busy} onClick={onUndo} aria-label={`Undo ${one.ref}`} data-adopt-undo="">
            Undo
          </Button>
        </div>
      ) : null}
    </li>
  )
}

/** Each item's state in a word, beside its line: never colour alone. */
const STATE_WORD: Readonly<Record<RunItemView['state'], string>> = { waiting: 'Waiting', proposed: 'Proposed', adopted: 'Adopted', out: 'Taken out' }
