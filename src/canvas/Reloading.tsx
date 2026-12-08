import { RefreshCw } from 'lucide-react'
import { useEffect, useId, useState } from 'react'

import { DropdownMenuItem } from '@/components/ui/dropdown-menu.tsx'
import { Label } from '@/components/ui/label.tsx'
import { Switch } from '@/components/ui/switch.tsx'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select.tsx'
import { fetchMayReload, fetchRestartRule, setMayReload, setRestartRule, type RestartRule } from '@/host/agentReloads.ts'
import type { Restartable } from '@/host/restartModule.ts'
import { MAY_RESTART, mayRestartSaid, OVER_WORK, overWorkSaid, RESTART_RULES } from '@/shared/agentRestart.ts'
import { markSaid, MAY_RELOAD, mayReloadSaid, RELOAD_LABEL, reloadArmed, type AgentRule, type ReloadMark } from '@/shared/frameReload.ts'
import { useArm } from './HeaderControls.tsx'
import { Hint } from './Hint.tsx'

const ROW = 'cursor-default text-xs'

/**
 * "Reload page" as the person presses it, the mark of an agent's reload or restart, and whether agents
 * may (`shared/frameReload.ts`, `shared/agentRestart.ts`).
 */

/**
 * The Container menu's row: a new document for the module's page in this window. One press; two for
 * a module that holds live sessions, where the first may have been meant for the row above and the
 * second ends shells. Disabled with the reason as text, never left out.
 */
export function ReloadRow({ name, reload }: { name: string; reload: { can: Restartable; ends: boolean; onReload(): void } }) {
  const [armed, setArmed] = useArm(name)
  const why = reload.can.ok ? null : reload.can.why
  return (
    <DropdownMenuItem
      className={`${ROW} data-[disabled]:pointer-events-auto${armed ? ' text-destructive focus:text-destructive' : ''}`}
      title={why ?? `load ${name}'s page again — its server goes on running; text the page has not saved may be lost`}
      data-frame="reload"
      data-armed={armed ? 'true' : undefined}
      disabled={why !== null}
      onSelect={(event) => {
        if (reload.ends && !armed) {
          event.preventDefault()
          setArmed(true)
          return
        }
        setArmed(false)
        reload.onReload()
      }}
    >
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <RefreshCw className="text-muted-foreground size-3.5" aria-hidden />
          <span className="flex-1">{armed ? reloadArmed : RELOAD_LABEL}</span>
        </span>
        {why ? (
          <span className="text-[10px] leading-tight whitespace-normal" data-reason>
            {why}
          </span>
        ) : null}
      </span>
    </DropdownMenuItem>
  )
}

/**
 * An agent reloaded this container's page, or restarted its module: who and why, in the tooltip and
 * to a screen reader, until it is pressed. The reason is the agent's own words, drawn as text.
 */
export function ReloadedMark({ mark, onSeen }: { mark: ReloadMark; onSeen?(): void }) {
  const said = markSaid(mark)
  return (
    <Hint label={`${said} — press to take this mark away`} side="bottom" align="start">
      <button
        type="button"
        aria-label={`${said} — take this mark away`}
        data-reloaded-by={mark.by}
        className="text-primary pointer-events-auto flex size-4 shrink-0 cursor-default items-center justify-center rounded"
        onMouseDown={(event) => event.stopPropagation()}
        onClick={onSeen}
      >
        <RefreshCw className="size-3" aria-hidden />
      </button>
    </Hint>
  )
}

/** Whether agents may reload a module's page: the person's rule, for this computer, in the module's settings window. */
export function AgentsMayReload({ module, name }: { module: string; name: string }) {
  const id = useId()
  const [may, setMay] = useState<boolean | null>(null)
  const [why, setWhy] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void fetchMayReload(module).then((read) => {
      if (live) setMay(read)
    })
    return () => {
      live = false
    }
  }, [module])
  /* Not read (an older host, or one that is not answering): nothing is claimed. */
  if (may === null) return null
  const change = async (next: boolean) => {
    const kept = await setMayReload(module, next)
    setWhy(kept === null ? 'Kehikot did not keep the change.' : null)
    if (kept !== null) setMay(kept)
  }
  return (
    <div className="flex items-start justify-between gap-3 text-xs" data-agents-may-reload={module}>
      <div className="flex min-w-0 flex-col gap-1">
        <Label htmlFor={id} className="text-xs font-medium">
          {MAY_RELOAD}
        </Label>
        <p id={`${id}-about`} className="text-muted-foreground leading-relaxed">
          {mayReloadSaid(name)}
        </p>
        {why ? (
          <span role="status" className="text-destructive">
            {why}
          </span>
        ) : null}
      </div>
      <Switch id={id} checked={may} aria-describedby={`${id}-about`} onCheckedChange={(next) => void change(next === true)} />
    </div>
  )
}

/**
 * How far agents may go in restarting a module: never, ask me (the default) or allowed, and whether
 * also while it runs something. The person's rule, for this computer, in the module's settings window.
 */
export function AgentsMayRestart({ module, name }: { module: string; name: string }) {
  const id = useId()
  const [rule, setRule] = useState<RestartRule | null>(null)
  const [why, setWhy] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void fetchRestartRule(module).then((read) => {
      if (live) setRule(read)
    })
    return () => {
      live = false
    }
  }, [module])
  /* Not read (an older host, or one that is not answering): nothing is claimed. */
  if (rule === null) return null
  const change = async (next: Partial<RestartRule>) => {
    const kept = await setRestartRule(module, next)
    setWhy(kept === null ? 'Kehikot did not keep the change.' : null)
    if (kept !== null) setRule(kept)
  }
  return (
    <div className="flex flex-col gap-2 text-xs" data-agents-may-restart={module}>
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor={id} className="text-xs font-medium">
            {MAY_RESTART}
          </Label>
          <p id={`${id}-about`} className="text-muted-foreground leading-relaxed">
            {mayRestartSaid(name)}
          </p>
        </div>
        <div className="w-28 shrink-0">
          <NativeSelect
            id={id}
            className="h-7 text-xs"
            value={rule.restart}
            aria-describedby={`${id}-about`}
            onChange={(event) => void change({ restart: event.target.value as AgentRule })}
          >
            {RESTART_RULES.map((one) => (
              <NativeSelectOption key={one.rule} value={one.rule}>
                {one.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
      </div>
      {rule.restart !== 'never' ? (
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <Label htmlFor={`${id}-work`} className="text-xs font-medium">
              {OVER_WORK}
            </Label>
            <p id={`${id}-work-about`} className="text-muted-foreground leading-relaxed">
              {overWorkSaid(name)}
            </p>
          </div>
          <Switch id={`${id}-work`} checked={rule.overWork} aria-describedby={`${id}-work-about`} onCheckedChange={(next) => void change({ overWork: next === true })} />
        </div>
      ) : null}
      {why ? (
        <span role="status" className="text-destructive">
          {why}
        </span>
      ) : null}
    </div>
  )
}
