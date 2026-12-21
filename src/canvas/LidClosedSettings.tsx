import { useEffect, useId, useRef, useState } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { Label } from '@/components/ui/label.tsx'
import { Switch } from '@/components/ui/switch.tsx'
import { cn } from '@/lib/utils'
import { LID_WORDS, lidDoor, lidSays, readAgainIn, type LidDoor, type LidStatus } from '@/host/lidClosed.ts'

const TONE_CLASS = {
  ok: 'border-emerald-600/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  quiet: 'text-muted-foreground',
  warn: 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300',
  bad: 'border-destructive/40 bg-destructive/10 text-destructive',
} as const

type LidClosedSettingsProps = { door?: LidDoor | null }

function useLidSetting({ door: given }: LidClosedSettingsProps) {
  /* Once: a new door each render would start reading again each render. */
  const [door] = useState(() => (given === undefined ? lidDoor() : given))
  const [status, setStatus] = useState<LidStatus | null>(null)
  const [read, setRead] = useState(false)
  const [explaining, setExplaining] = useState(false)
  const live = useRef(true)
  const id = useId()

  useEffect(() => {
    live.current = true
    if (!door) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const again = async () => {
      const now = await door.status()
      if (!live.current) return
      setStatus(now)
      setRead(true)
      const wait = readAgainIn(now)
      // kehikot-polling: allow reads the lid status again only when the last answer says when (readAgainIn), while open
      if (wait !== null) timer = setTimeout(again, wait)
    }
    void again()
    return () => {
      live.current = false
      if (timer) clearTimeout(timer)
    }
  }, [door])

  const send = async (change: { wanted?: boolean; onlyOnPower?: boolean }) => {
    if (!door) return
    const now = await door.set(change)
    if (live.current && now) setStatus(now)
  }

  return { door, status, read, explaining, setExplaining, id, send }
}

/**
 * Settings › This computer › Keep working with the lid closed. The desktop shell keeps the setting
 * and acts on the machine (`src/host/lidClosed.ts` says how); this draws what it answers, reads
 * again while shown, and sends a press. Turning it on explains first, then asks the shell, which
 * asks macOS.
 */
export function LidClosedSettings(props: LidClosedSettingsProps) {
  const { door, status, read, explaining, setExplaining, id, send } = useLidSetting(props)

  if (!door || (read && !status)) {
    return (
      <p className="text-muted-foreground text-xs leading-relaxed" data-lid-closed="none">
        {door ? LID_WORDS.oldShell : LID_WORDS.noShell}
      </p>
    )
  }
  if (!status) return null

  const said = lidSays(status)
  const asking = status.state === 'asking'
  const unavailable = status.state === 'unavailable'

  return (
    <div className="divide-y rounded-lg border px-4" data-lid-closed={status.state}>
      <div className="flex min-w-0 items-start justify-between gap-4 py-3.5">
        <div className="min-w-0 space-y-1">
          <Label htmlFor={id} className="text-sm leading-snug">
            {LID_WORDS.label}
          </Label>
          <p id={`${id}-about`} className="text-muted-foreground text-xs leading-relaxed">
            {LID_WORDS.description}
          </p>
        </div>
        <Switch
          id={id}
          checked={status.wanted || explaining}
          disabled={asking || unavailable}
          aria-describedby={`${id}-about ${id}-state`}
          className="mt-0.5"
          onCheckedChange={(on) => {
            if (on) setExplaining(true)
            else {
              setExplaining(false)
              void send({ wanted: false })
            }
          }}
        />
      </div>
      {explaining && !status.wanted ? (
        <div className="space-y-2 py-3.5" data-lid-explain>
          <p className="text-xs leading-relaxed">{LID_WORDS.explain}</p>
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={() => {
                setExplaining(false)
                void send({ wanted: true })
              }}
              data-lid-ask
            >
              {LID_WORDS.ask}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setExplaining(false)}>
              {LID_WORDS.cancel}
            </Button>
          </div>
        </div>
      ) : null}
      <OnlyOnPower status={status} disabled={asking || unavailable} onChange={(onlyOnPower) => void send({ onlyOnPower })} />
      <div className="flex min-w-0 items-center justify-between gap-3 py-3">
        <p id={`${id}-state`} role="status" className={cn('min-w-0 rounded-md border px-2 py-1 text-xs leading-relaxed', TONE_CLASS[said.tone])} data-tone={said.tone} data-lid-says>
          {said.says}
        </p>
        {said.retry ? (
          <Button size="sm" variant="outline" onClick={() => void send({})} data-lid-retry>
            {LID_WORDS.retry}
          </Button>
        ) : null}
      </div>
    </div>
  )
}

function OnlyOnPower({ status, disabled, onChange }: { status: LidStatus; disabled: boolean; onChange(on: boolean): void }) {
  const id = useId()
  return (
    <div className="flex min-w-0 items-start justify-between gap-4 py-2.5">
      <div className={cn('min-w-0 space-y-1', disabled && 'opacity-60')}>
        <Label htmlFor={id} className="text-xs leading-snug font-normal">
          {LID_WORDS.onlyOnPower}
        </Label>
        <p id={`${id}-about`} className="text-muted-foreground text-xs leading-relaxed">
          {LID_WORDS.onlyOnPowerAbout}
        </p>
      </div>
      <Switch id={id} checked={status.onlyOnPower} disabled={disabled} onCheckedChange={onChange} aria-describedby={`${id}-about`} className="mt-0.5" data-lid-only-on-power />
    </div>
  )
}
