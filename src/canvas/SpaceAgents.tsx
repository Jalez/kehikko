import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button.tsx'
import { PRIMARY_SAID, type KehikkoSettingsAnswer } from '@/shared/kehikkoSettings.ts'
import { AgentCubes } from './KehikkoSettings.tsx'

type ChangeFallback = (role: 'secondary' | 'tertiary', id: string | null) => Promise<void>

/** Space settings › Agents: the same cubes, what they mean, and a quiet reminder after Later. */
export function AgentsSection({
  answer,
  trouble,
  onChoose,
  onFallback,
}: {
  answer: KehikkoSettingsAnswer | null
  trouble: string | null
  onChoose(id: string): Promise<void>
  onFallback?: ChangeFallback
}) {
  const [picked, setPicked] = useState<string | null>(answer?.primary ?? null)
  const [busy, setBusy] = useState(false)
  useEffect(() => setPicked(answer?.primary ?? null), [answer?.primary])
  if (trouble) return <p className="text-destructive text-sm">{trouble}</p>
  if (!answer) return <p className="text-muted-foreground text-sm">Reading…</p>
  const { agents, primary, settings } = answer
  const unavailable = [settings.primary, settings.secondary, settings.tertiary].filter(id => id && !agents.some(a => a.id === id))
  const resolve = settings.conflict || (!!settings.primary && !primary)
  const later = primary === null && agents.length >= 2 && agents.every((one) => settings.later.includes(one.id))
  return (
    <div className="flex flex-col gap-4" data-settings-target="primary-agent">
      <p className="text-sm leading-relaxed">{PRIMARY_SAID.implications}</p>
      {settings.conflict && <p role="alert">The layouts do not identify one primary agent. Choose this space’s primary agent to resume routing.</p>}
      {unavailable.length > 0 && <p role="status">Saved but unavailable here — {unavailable.join(', ')}. Switching layouts keeps these choices.
        {settings.secondary && !primary && ' The secondary agent alone cannot start work assigned to the primary. Add the primary to this kehikko or choose a new primary.'}
      </p>}
      {!resolve && agents.length === 0 ? <p className="text-muted-foreground text-sm">{PRIMARY_SAID.zero}</p> : null}
      {!resolve && agents.length === 1 ? <p className="text-muted-foreground text-sm">{PRIMARY_SAID.one}</p> : null}
      {!resolve && agents.length >= 2 && primary === null ? (
        <p className="bg-muted/60 rounded-lg px-3 py-2 text-xs leading-relaxed" data-primary-reminder={later ? 'later' : 'none'}>
          {later ? PRIMARY_SAID.later : PRIMARY_SAID.none}
        </p>
      ) : null}
      {agents.length >= 2 || (resolve && agents.length > 0) ? (
        <>
          <h3 className="text-sm font-medium">Primary agent</h3>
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
      {settings.primary && onFallback && (
        <Fallbacks answer={answer} unavailable={unavailable} disabled={busy || picked !== primary}
          change={async (role, id) => {
            setBusy(true)
            try {
              await onFallback(role, id)
            } finally {
              setBusy(false)
            }
          }}
        />
      )}
    </div>
  )
}

function Fallbacks({ answer, disabled, unavailable, change }: {
  answer: KehikkoSettingsAnswer
  disabled: boolean
  unavailable: readonly (string | null | undefined)[]
  change: ChangeFallback
}) {
  const { primary, agents, settings } = answer
  return (
    <fieldset disabled={disabled} className="flex flex-col gap-3">
      <legend className="mb-1 text-sm font-medium">Optional fallbacks</legend>
      <p className="text-muted-foreground text-xs">Choose a secondary before a tertiary. Clearing the secondary clears both fallbacks.</p>
      {(['secondary', 'tertiary'] as const).map(role => {
        const saved = settings[role]
        const other = role === 'secondary' ? settings.tertiary : settings.secondary
        const ready = primary && (role === 'secondary' || (settings.secondary && !unavailable.includes(settings.secondary)))
        return (
          <label key={role} className="flex items-center justify-between gap-3 text-sm">
            {role === 'secondary' ? 'Secondary agent' : 'Tertiary agent'}
            <select
              className="bg-card min-w-0 max-w-3/5 rounded border p-2"
              data-fallback={role}
              value={saved ?? ''}
              disabled={!ready && !saved}
              onChange={event => void change(role, event.target.value || null)}
            >
              <option value="">None</option>
              {saved && unavailable.includes(saved) && <option disabled value={saved}>{saved} (unavailable)</option>}
              {agents.filter(a => a.id !== settings.primary && a.id !== other).map(a =>
                <option disabled={!ready} key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        )
      })}
    </fieldset>
  )
}
