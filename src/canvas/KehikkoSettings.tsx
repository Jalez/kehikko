import { AgentSpace } from '@/host/primaryStore.ts'
import { useContext } from 'react'
import { BookOpen, Bot, Check, SlidersHorizontal } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, memo } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { Dialog } from '@/components/ui/dialog.tsx'
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal.tsx'
import { KEHIKKO_SECTIONS, PRIMARY_SAID, type AgentChoice, type KehikkoSection, type KehikkoSettingsAnswer } from '@/shared/kehikkoSettings.ts'
import { fetchKehikkoSettings, postKehikkoSettings } from '@/host/kehikkoSettingsClient.ts'
import { ModuleIcon } from './ModuleIcon.tsx'
import { whenNoDialog } from '@/host/dialogs.ts'

/**
 * Kehikko settings: one kehikko's own settings, drawn as that kehikko's settings window —
 * General (its name), Skills (the person's skills for it) and Agents (which agent module is the
 * primary one). Opened from Settings in each kehikko’s ⋯ menu, or by
 * `openKehikkoSettings(section, target, kehikko)` from anywhere; `AgentSettingsHost` hears it.
 *
 * And the question that comes by itself: when a kehikko has two or more agent modules and none is
 * primary, `PrimaryAgentDialog` asks which one is. See `src/shared/kehikkoSettings.ts` for what that
 * decides.
 */

export interface KehikkoRef {
  id: number
  name: string
  project: number | null
}

const SECTION_SAID: Record<KehikkoSection, { title: string; icon: typeof Bot }> = {
  general: { title: 'General', icon: SlidersHorizontal },
  skills: { title: 'Skills', icon: BookOpen },
  agents: { title: 'Agents', icon: Bot },
}

/* ------------------------------------------------------------ the cubes */

/**
 * The agent modules as cubes, like their tiles on the canvas: the icon, large, and the name. One is
 * picked at a time. A radio group to assistive technology: Tab reaches the group, the arrow keys
 * move and pick, Space or Enter picks the one focused.
 */
export function AgentCubes({
  agents,
  picked,
  onPick,
  label,
  current = null,
}: {
  agents: readonly AgentChoice[]
  picked: string | null
  onPick(id: string): void
  label: string
  /** The primary as it is now, marked as such. */
  current?: string | null
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const focusIndex = Math.max(0, agents.findIndex((one) => one.id === picked))
  const move = (from: number, by: number) => {
    if (!agents.length) return
    const to = (from + by + agents.length) % agents.length
    onPick(agents[to]!.id)
    refs.current[to]?.focus()
  }
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2" data-agent-cubes="">
      {agents.map((agent, index) => {
        const on = agent.id === picked
        return (
          <button
            key={agent.id}
            ref={(node) => {
              refs.current[index] = node
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={index === focusIndex ? 0 : -1}
            data-agent-cube={agent.id}
            data-picked={on ? 'true' : undefined}
            onClick={() => onPick(agent.id)}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
                event.preventDefault()
                move(index, 1)
              } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
                event.preventDefault()
                move(index, -1)
              } else if (event.key === 'Home') {
                event.preventDefault()
                move(0, 0)
              } else if (event.key === 'End') {
                event.preventDefault()
                move(agents.length - 1, 0)
              } else if (event.key === ' ' || event.key === 'Enter') {
                event.preventDefault()
                onPick(agent.id)
              }
            }}
            className={`bg-card hover:bg-accent/40 focus-visible:ring-ring relative flex aspect-square flex-col items-center justify-center gap-1.5 overflow-hidden rounded-lg border p-2 text-center transition-colors focus-visible:ring-2 focus-visible:outline-none ${on ? 'border-primary ring-primary ring-2' : ''}`}
          >
            {on ? (
              <span className="bg-primary text-primary-foreground absolute top-1.5 right-1.5 flex size-4 items-center justify-center rounded-full" aria-hidden>
                <Check className="size-3" />
              </span>
            ) : null}
            <ModuleIcon id={agent.id} icon={agent.icon} name={agent.name} className="text-foreground size-8 shrink-0" />
            <span data-agent-name="" className="w-full truncate text-xs font-medium">{agent.name}</span>
            {current === agent.id && !on ? <span className="text-muted-foreground text-[11px]">primary now</span> : null}
          </button>
        )
      })}
    </div>
  )
}

/* ------------------------------------------------------------ the question */

/** "Which agent is primary here?": the cubes, what choosing means, Confirm selection and Later. */
export function PrimaryAgentDialog({
  open,
  kehikkoName,
  agents,
  onConfirm,
  onLater,
}: {
  open: boolean
  kehikkoName: string
  agents: readonly AgentChoice[]
  onConfirm(id: string): void | Promise<void>
  onLater(): void | Promise<void>
}) {
  const [picked, setPicked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (open) setPicked(null)
  }, [open])
  const act = async (what: () => void | Promise<void>) => {
    setBusy(true)
    try {
      await what()
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : void act(onLater))}>
      <ModalContent className="sm:max-w-lg" data-primary-agent="">
        <ModalHeader title={PRIMARY_SAID.title} context={kehikkoName} description={PRIMARY_SAID.lede} descriptionClassName="text-sm leading-relaxed" />
        <ModalBody>
          <p className="text-sm leading-relaxed" data-primary-implications="">
            {PRIMARY_SAID.implications}
          </p>
          <AgentCubes agents={agents} picked={picked} onPick={setPicked} label="Agents on this kehikko" />
        </ModalBody>
        <ModalFooter>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void act(onLater)} data-primary-later="">
            Later
          </Button>
          <Button type="button" size="sm" disabled={busy || picked === null} onClick={() => picked && void act(() => onConfirm(picked))} data-primary-confirm="">
            Confirm selection
          </Button>
        </ModalFooter>
      </ModalContent>
    </Dialog>
  )
}

/* ------------------------------------------------------------ the window */

/** Kehikko settings › Agents: the same cubes, what they mean, and a quiet reminder after Later. */
export function AgentsSection({
  answer,
  trouble,
  onChoose,
  onSecondary,
}: {
  answer: KehikkoSettingsAnswer | null
  trouble: string | null
  onChoose(id: string): Promise<void>
  onSecondary?(id: string | null): Promise<void>
}) {
  const [picked, setPicked] = useState<string | null>(answer?.primary ?? null)
  const [busy, setBusy] = useState(false)
  useEffect(() => setPicked(answer?.primary ?? null), [answer?.primary])
  if (trouble) return <p className="text-destructive text-sm">{trouble}</p>
  if (!answer) return <p className="text-muted-foreground text-sm">Reading…</p>
  const { agents, primary, settings } = answer
  const unavailable = [settings.primary, settings.secondary].filter(id => id && !agents.some(a => a.id === id))
  const resolve = settings.conflict || (!!settings.primary && !primary)
  const later = primary === null && agents.length >= 2 && agents.every((one) => settings.later.includes(one.id))
  return (
    <div className="flex flex-col gap-4" data-settings-target="primary-agent">
      <p className="text-sm leading-relaxed">{PRIMARY_SAID.implications}</p>
      {settings.conflict && <p role="alert">The layouts do not identify one primary agent. Choose this space’s primary agent to resume routing.</p>}
      {unavailable.length > 0 && <p role="status">Saved but unavailable here — {unavailable.join(', ')}. Switching layouts keeps these choices.
        {settings.secondary && !primary && ' The secondary agent alone cannot start work assigned to the primary. Add the primary to this kehikko or choose a new primary.'}
      </p>}
      {onSecondary && settings.primary && (settings.secondary || agents.length > 1) && (
        <label className="flex items-center justify-between gap-3 text-sm">
          Secondary agent
          <select
            className="bg-card rounded border p-2"
            value={settings.secondary ?? ''}
            disabled={busy}
            onChange={async event => {
              setBusy(true)
              try {
                await onSecondary(event.target.value || null)
              } finally {
                setBusy(false)
              }
            }}
          >
            <option value="">None</option>
            {settings.secondary && unavailable.includes(settings.secondary) && <option disabled value={settings.secondary}>{settings.secondary} (unavailable)</option>}
            {agents.filter(a => a.id !== settings.primary).map(a => <option disabled={!primary} key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
      )}
      {!resolve && agents.length === 0 ? <p className="text-muted-foreground text-sm">{PRIMARY_SAID.zero}</p> : null}
      {!resolve && agents.length === 1 ? <p className="text-muted-foreground text-sm">{PRIMARY_SAID.one}</p> : null}
      {!resolve && agents.length >= 2 && primary === null ? (
        <p className="bg-muted/60 rounded-lg px-3 py-2 text-xs leading-relaxed" data-primary-reminder={later ? 'later' : 'none'}>
          {later ? PRIMARY_SAID.later : PRIMARY_SAID.none}
        </p>
      ) : null}
      {agents.length >= 2 || (resolve && agents.length > 0) ? (
        <>
          <AgentCubes agents={agents} picked={picked} onPick={setPicked} label="Primary agent" current={primary} />
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              disabled={busy || picked === null || picked === primary}
              data-primary-confirm=""
              onClick={async () => {
                if (!picked) return
                setBusy(true)
                try {
                  await onChoose(picked)
                } finally {
                  setBusy(false)
                }
              }}
            >
              Confirm selection
            </Button>
          </div>
        </>
      ) : null}
    </div>
  )
}

/** What the host answered to a rename: done, or why not, in words. */
export type RenameResult = { ok: true } | { ok: false; why: string }

/** The Kehikko pages a kehikko has: Skills only for a kehikko in a project. */
export function kehikkoSectionsOf(kehikko: KehikkoRef): readonly KehikkoSection[] {
  return KEHIKKO_SECTIONS.filter((one) => one !== 'skills' || kehikko.project !== null)
}

export const KEHIKKO_SECTION_SAID = SECTION_SAID

/* ------------------------------------------------------------ held once, in the app */

/**
 * The primary-agent question, held once beside the app's other windows. A kehikko's own settings
 * are its own settings window (`KehikkoPage`, opened by `openKehikkoSettings`).
 *
 * The question is asked for the kehikko on screen: on opening it, and whenever what is placed on it
 * changes (a person adding a module, or an agent through `place_modules`, which the page sees on its
 * next read of the kehikot). The server says whether it is due (`choiceDue`); a question the person
 * closed is not asked again for the same kehikko until its agent modules change.
 */
function KehikkoSettingsHostNow({
  open,
  load = fetchKehikkoSettings,
  save = postKehikkoSettings,
}: {
  open: (KehikkoRef & { placements: readonly { i: string }[] }) | null
  load?: typeof fetchKehikkoSettings
  save?: typeof postKehikkoSettings
}) {
  const [asking, setAsking] = useState<{ kehikko: number; name: string; agents: AgentChoice[] } | null>(null)
  const asked = useRef(new Set<string>())

  const space = useContext(AgentSpace)
  const openId = open?.id ?? null

  /* What is placed on the kehikko on screen: the question is looked at again when it changes. */
  const placed = open ? [...new Set(open.placements.map((one) => one.i))].sort().join('\n') : ''
  const openName = open?.name ?? ''
  useEffect(() => {
    setAsking(null)
    if (openId === null || open?.project === null || !placed) return
    let alive = true
    let stop = () => {}
    load(openId, undefined, space).then(
      (got) => {
        if (!alive || !got.due) return
        const seen = `${space}\n${openId}\n${got.agents.map((one) => one.id).sort().join('\n')}`
        if (asked.current.has(seen)) return
        stop = whenNoDialog(() => {
          if (!alive) return
          asked.current.add(seen)
          setAsking({ kehikko: openId, name: openName, agents: got.agents })
        })
      },
      () => undefined,
    )
    return () => {
      alive = false
      stop()
    }
  }, [openId, open?.project, placed, openName, load, space])

  const close = useCallback(() => setAsking(null), [])

  return (
    <>
      <PrimaryAgentDialog
        open={asking !== null}
        kehikkoName={asking?.name ?? ''}
        agents={asking?.agents ?? []}
        onConfirm={async (primary) => {
          if (!asking) return
          await save(asking.kehikko, { primary }, space).catch(() => undefined)
          close()
        }}
        onLater={async () => {
          if (!asking) return
          await save(asking.kehikko, { later: true }, space).catch(() => undefined)
          close()
        }}
      />
    </>
  )
}

/* Drawn again only when its own props change, not on every render of the page around it (`dev/perf/renders.mjs`). */
export const KehikkoSettingsHost = memo(KehikkoSettingsHostNow)
