import { MessageCircleQuestion, Hourglass } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.tsx'
import { postKehikkoSettings } from '@/host/kehikkoSettingsClient.ts'
import { PARENTS_DOOR, type ParentsDoor } from '@/host/parentsClient.ts'
import { agoWords } from '@/host/spaceRecency.ts'
import { WHICH_WORDS as W, waitingSaid, waits, type DelegateAsks, type DelegateChat, type Waiting } from '@/shared/delegating.ts'
import type { ParentsView } from '@/shared/orchestrator.ts'
import { IconButton } from './IconButton.tsx'

/**
 * The question in a space's header about who hands out its work (Jalez/kehikko#1175, #1176), there only while there is
 * one to ask (`ParentLine.asks`): which of its agent's conversations, what to do with work that waits with another one,
 * or who takes over while the primary agent is out of usage. One press answers, and a line says what came of it.
 */
export interface WhoDoor {
  choose: ParentsDoor['choose']
  secondary(kehikko: number, module: string): Promise<unknown>
}
const DOOR: WhoDoor = { choose: PARENTS_DOOR.choose, secondary: (kehikko, module) => postKehikkoSettings(kehikko, { secondary: module }) }

function What({ waiting }: { waiting: Waiting }) {
  return (
    <details className="text-xs" data-who-waits>
      <summary className="text-muted-foreground cursor-pointer">{W.details}</summary>
      <ul className="mt-1 list-disc space-y-0.5 pl-4 break-words">
        {waiting.queued.map((one) => <li key={one.id}>{one.title}</li>)}
        {waiting.watches.map((one) => <li key={one.id}>{one.about}</li>)}
      </ul>
    </details>
  )
}

/** Several conversations of one agent, each by its title, with one button. */
function Which({ name, which, busy, choose }: { name: string; which: NonNullable<DelegateAsks['which']>; busy: boolean; choose(one: DelegateChat): void }) {
  const moves = waitingSaid(which.waiting)
  return (
    <section className="space-y-2">
      <p>{W.which(name, which.chats.length, which.agent)}</p>
      {moves ? (
        <>
          <p className="text-muted-foreground text-xs">{W.move(moves, waits(which.waiting))}</p>
          <What waiting={which.waiting} />
        </>
      ) : null}
      <ul className="space-y-2">
        {which.chats.map((one) => (
          <li key={`${one.module}\n${one.session}`} className="space-y-1.5 rounded-md border p-2" data-who-chat>
            <p className="font-medium">{one.title}</p>
            <p className="text-muted-foreground text-xs">{W.role(one.agent, which.role)}{one.at === null ? '' : ` · ${W.active(agoWords(one.at, Date.now()))}`}</p>
            <Button size="sm" variant="secondary" className="h-auto min-h-7 w-full whitespace-normal" disabled={busy} data-who-use onClick={() => choose(one)}>
              {W.use}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function WhoHandsOut({ project, space, name, asks, onView, door = DOOR }: {
  project: number
  space: readonly string[]
  name: string
  asks: DelegateAsks | undefined
  onView(view: ParentsView): void
  door?: WhoDoor
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<{ text: string; trouble: boolean } | null>(null)
  const place = `${project}:${space.join('/')}`
  useEffect(() => {
    setSaid(null)
    setOpen(false)
  }, [place])
  /* What a press came to stands until the popover is closed, though nothing is left to ask. */
  if (!asks && !(open && said)) return null

  const press = async (act: () => Promise<{ ok: boolean; why?: string; view?: ParentsView }>, done: string) => {
    if (busy) return
    setBusy(true)
    setSaid(null)
    const got = await act().catch((error: unknown) => ({ ok: false, why: error instanceof Error ? error.message : 'Kehikot did not answer.', view: undefined }))
    setBusy(false)
    setSaid(got.ok ? { text: done, trouble: false } : { text: got.why || 'Kehikot did not say why.', trouble: true })
    if (got.ok && got.view) onView(got.view)
  }
  const choose = (chat: DelegateChat, owner: { module: string; session: string } | null, waiting: Waiting, done: string) => {
    const to = { module: chat.module, session: chat.session }
    const transfer = waits(waiting) ? { project, space: [...space], from: owner, to, queued: waiting.queued.map((one) => one.id), watches: waiting.watches.map((one) => one.id) } : undefined
    return press(() => door.choose(project, [...space], to, owner, transfer), done)
  }
  const { which, left, takeOver } = asks ?? {}
  const Icon = which || takeOver ? MessageCircleQuestion : Hourglass
  const leftSaid = left ? waitingSaid(left.waiting) : null

  return (
    <Popover open={open} onOpenChange={(next) => (setOpen(next), next || setSaid(null))}>
      <PopoverTrigger asChild>
        <IconButton label={W.open} className={`size-6 shrink-0 ${which || takeOver ? 'text-amber-600 dark:text-amber-400' : ''}`} data-who-hands-out={which ? 'which' : takeOver ? 'take-over' : 'left'}>
          <Icon aria-hidden className="size-3.5" />
        </IconButton>
      </PopoverTrigger>
      <PopoverContent aria-label={W.open} align="start" collisionPadding={8} className="max-h-[min(28rem,var(--radix-popover-content-available-height))] w-[min(20rem,calc(100vw-1rem))] space-y-3 overflow-y-auto p-3 text-sm break-words" data-who-panel>
        {takeOver ? (
          <section className="space-y-2">
            <p>{W.takeOver(takeOver.out)}</p>
            {takeOver.agents.length === 0 ? <p className="text-muted-foreground text-xs">{W.nobody(takeOver.out)}</p> : null}
            {takeOver.agents.map((one) => (
              <Button key={one.module} size="sm" variant="secondary" className="h-auto min-h-8 w-full whitespace-normal" disabled={busy} data-who-pick={one.module}
                onClick={() => void press(async () => (await door.secondary(takeOver.kehikko.id, one.module), { ok: true }), W.picked(one.name, takeOver.out))}>
                {W.pick(one.name)}
              </Button>
            ))}
          </section>
        ) : null}
        {which ? <Which name={name} which={which} busy={busy} choose={(one) => void choose(one, which.owner, which.waiting, W.used(one.title))} /> : null}
        {left && leftSaid ? (
          <section className="space-y-2">
            <p>{W.left(leftSaid, waits(left.waiting), left.waiting.agent, left.returns)}</p>
            <What waiting={left.waiting} />
            <Button size="sm" variant="secondary" className="h-auto min-h-8 w-full whitespace-normal" disabled={busy} data-who-move onClick={() => void choose(left.to, { module: left.to.module, session: left.to.session }, left.waiting, W.moved(leftSaid, left.to.title))}>
              {W.moveTo(left.to.agent)}
            </Button>
          </section>
        ) : null}
        {said ? <p role={said.trouble ? 'alert' : 'status'} className={said.trouble ? 'text-destructive text-xs' : 'text-xs'} data-who-said>{said.text}</p> : null}
      </PopoverContent>
    </Popover>
  )
}
