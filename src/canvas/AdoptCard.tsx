import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { CARD_SAID, cardOf, confirmable, type AdoptRunView, type CardAction, type CardState } from '@/shared/adoptRuns.ts'
import { fetchRuns, postAdopt, postRunDismiss, postRunStop, postRunUndo } from '@/host/adoptClient.ts'
import { TRACKER_NOTICES_MODULE } from '@/shared/trackerNotices.ts'

/**
 * The cards that stay bottom-right while adoptions go on (`src/shared/adoptRuns.ts`): one per run,
 * stacked, newest on top — "Adopting 5 items with Claude…" with Open and Stop, then "Claude proposes
 * Results" with Confirm, "Adopted into Results" with Undo — and gone when the run ends and its time is up,
 * or the person closes it. What each says and offers is `cardOf`, from the server's run record alone
 * (`GET /host/inbox/runs`), read again whenever the host's record moves (`news`): the dialog can be closed
 * at any time, and a reload or an app restart shows the same cards.
 *
 * Reached by keyboard (each card is a labelled region of buttons), named for a screen reader, and never
 * colour alone: every state is a word beside its mark. A card that comes to need the person says so
 * once, politely (its line is a live status); the sound is the Inbox's own, for the conversation's item.
 */

export interface AdoptCardsProps {
  /** Moves when any project's record does: the runs are read again then, never on a clock. */
  news: string | number
  /** Open the run's dialog. */
  onOpen(run: AdoptRunView): void
}

/** A state's mark, drawn beside its word (the word is what says it; the mark is decoration). */
const MARK: Readonly<Record<CardState, string>> = {
  starting: '…',
  working: '…',
  'needs-you': '?',
  proposed: '→',
  adopted: '✓',
  stopped: '■',
  failed: '!',
}

export function AdoptCards({ news, onOpen }: AdoptCardsProps) {
  const [runs, setRuns] = useState<readonly AdoptRunView[]>([])
  const [again, setAgain] = useState(0)
  useEffect(() => {
    let current = true
    void fetchRuns().then((got) => {
      /* No answer leaves what is drawn as it was. */
      if (current && got) setRuns(got)
    })
    return () => {
      current = false
    }
  }, [news, again])
  if (!runs.length) return null
  return (
    <div className="pointer-events-none fixed right-4 bottom-4 z-40 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2" data-adopt-cards="">
      {runs.map((run) => (
        <AdoptCard key={run.id} run={run} onOpen={() => onOpen(run)} onDone={() => setAgain((n) => n + 1)} />
      ))}
    </div>
  )
}

export function AdoptCard({ run, onOpen, onDone }: { run: AdoptRunView; onOpen(): void; onDone(): void }) {
  const card = cardOf(run)
  const [busy, setBusy] = useState(false)
  const [trouble, setTrouble] = useState<string | null>(null)
  const act = async (go: () => Promise<string | null>) => {
    setBusy(true)
    setTrouble(null)
    const why = await go().catch((error: unknown) => (error instanceof Error ? error.message : String(error)))
    setBusy(false)
    if (why) setTrouble(why)
    onDone()
  }
  const run_: Readonly<Record<Exclude<CardAction, 'open'>, () => Promise<string | null>>> = {
    stop: async () => {
      const got = await postRunStop(run.project, run.id)
      return got.outcome === 'stopped' ? null : got.why
    },
    confirm: async () => {
      for (const one of confirmable(run)) {
        const got = await postAdopt(run.project, { module: TRACKER_NOTICES_MODULE, id: one.id }, one.proposal!.epic, one.proposal!.parts, run.kehikko, null, one.proposal!.conversations)
        if (got.outcome !== 'adopted') return `${one.ref}: ${got.why || 'not adopted'}`
      }
      return null
    },
    undo: async () => {
      const got = await postRunUndo(run.project, run.id)
      return got.outcome === 'done' ? null : got.why
    },
    close: async () => {
      const got = await postRunDismiss(run.project, run.id)
      return got.outcome === 'done' ? null : got.why
    },
  }
  const where = run.projectName ? ` in ${run.projectName}` : ''
  return (
    <section
      className="bg-popover text-popover-foreground pointer-events-auto rounded-lg border p-3 text-sm shadow-lg"
      aria-label={`Adoption${where}: ${card.badge}. ${card.line}`}
      data-adopt-card={run.id}
      data-adopt-card-state={card.state}
    >
      <p className="flex items-center gap-1.5 text-xs font-medium" data-adopt-card-badge="">
        <span aria-hidden className="inline-flex size-4 items-center justify-center rounded-full border text-[10px] leading-none">
          {MARK[card.state]}
        </span>
        <span>{card.badge}</span>
        {where ? <span className="text-muted-foreground truncate font-normal">{where}</span> : null}
      </p>
      {/* A live status: said once each time the line changes — when it comes to need the person, among others. */}
      <p className="mt-1 break-words" role="status" data-adopt-card-line="">
        {card.line}
      </p>
      {trouble ? (
        <p className="text-destructive mt-1 text-xs" data-adopt-card-trouble="">
          {trouble}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap justify-end gap-1.5">
        {card.actions.map((action) => (
          <Button
            key={action}
            size="sm"
            className="h-7"
            variant={action === 'confirm' || (action === 'open' && card.state === 'needs-you') ? 'default' : action === 'close' ? 'ghost' : 'outline'}
            disabled={busy && action !== 'open'}
            aria-label={`${CARD_SAID[action]}: ${card.line}`}
            data-adopt-card-act={action}
            onClick={() => (action === 'open' ? onOpen() : void act(run_[action]))}
          >
            {CARD_SAID[action]}
          </Button>
        ))}
      </div>
    </section>
  )
}
