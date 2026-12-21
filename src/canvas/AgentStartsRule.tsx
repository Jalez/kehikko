import { useId, useState } from 'react'
import { Button } from '@/components/ui/button.tsx'
import { openModuleSettings } from '@/host/openSettings.ts'
import { heldSays, type SetupHolder } from '@/shared/agentSettings.ts'
import { STARTS_COUNTS, STARTS_MOST, STARTS_MOST_DEFAULT, STARTS_RULES, STARTS_WORDS, type StartsCount, type StartsMost, type StartsRule } from '@/shared/serviceCalls.ts'
import { startsCountRead } from '@/shared/countRead.ts'
import { Heading, NumberInSentence, SettingTrouble } from './settingsKit.tsx'

/**
 * "Agents may start agents": never, or within the limits, which are said with the person's own numbers
 * (`src/shared/serviceCalls.ts`). The numbers can be set whichever is chosen: no change of one is a change of
 * the rule. The person's alone to change.
 */
export function AgentStartsRule({ rule, most, onChange }: { rule: StartsRule; most?: StartsMost; onChange(starts: { rule: StartsRule } | { most: Partial<StartsMost> }): void }) {
  const name = useId()
  return (
    <>
      <Heading id="agent-starts" lead={STARTS_WORDS.lead}>
        {STARTS_WORDS.title}
      </Heading>
      <fieldset className="min-w-0" data-agent-starts={rule}>
        <legend className="mb-2 text-sm font-medium">{STARTS_WORDS.legend}</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {STARTS_RULES.map((one) => (
            <label
              key={one}
              className="hover:bg-accent/50 has-[:checked]:border-primary has-[:checked]:bg-accent/60 has-[:focus-visible]:ring-ring/50 flex min-w-0 cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs leading-snug has-[:focus-visible]:ring-[3px]"
            >
              <input type="radio" name={name} value={one} className="accent-primary mt-0.5 size-3.5 shrink-0 outline-none" checked={rule === one} onChange={() => onChange({ rule: one })} />
              <span className="min-w-0">{STARTS_WORDS.rules[one](most ?? STARTS_MOST_DEFAULT)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {most ? (
        <>
          <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2" data-agent-starts-most>
            {STARTS_COUNTS.map((which) => (
              <StartsCountField key={which} which={which} value={most[which]} onChange={(count) => onChange({ most: { [which]: count } })} />
            ))}
          </div>
          <p className="text-muted-foreground text-xs leading-relaxed">{STARTS_WORDS.change}</p>
        </>
      ) : null}
      <p className="text-muted-foreground text-xs leading-relaxed">{STARTS_WORDS.press}</p>
    </>
  )
}

/** "At most N at work at once", "At most N an hour": the sentence is the field's label. */
function StartsCountField({ which, value, onChange }: { which: StartsCount; value: number; onChange(count: number): void }) {
  const words = STARTS_WORDS.counts[which]
  const [refused, setRefused] = useState<string | null>(null)
  return (
    <div className="min-w-0 space-y-2">
      <NumberInSentence
        before={words.before}
        after={words.after}
        about={STARTS_WORDS.countAbout(which)}
        value={value}
        bounds={STARTS_MOST[which]}
        read={(text) => {
          /* Past the bounds is refused in words, never clamped and saved (#741); the field goes back to what is kept. */
          const got = startsCountRead(which, text)
          setRefused(got.ok ? null : got.why)
          return got.ok ? got.value : null
        }}
        onChange={onChange}
        inputAttrs={{ 'data-agent-starts-count': which }}
      />
      {refused ? <SettingTrouble>{refused}</SettingTrouble> : null}
    </div>
  )
}

/**
 * Where the agent setup is chosen: the agent module that holds it (protocol 2.91.0, `agent.setup`),
 * with a press that opens that module's own settings window. Its name and program are data from it.
 */
export function HeldBy({ holder, on, what }: { holder: SetupHolder | null | undefined; on: boolean; what: string }) {
  return (
    <div className="rounded-lg border px-4 py-3" data-held-by={holder?.module ?? ''}>
      <p className="text-sm font-medium">{on ? `${what}.` : 'Off: nothing is set up for you.'}</p>
      <p className="text-muted-foreground mt-1 text-xs leading-relaxed">{heldSays(holder)}</p>
      {holder ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-2 h-7"
          data-press="setup-settings"
          onClick={() => openModuleSettings(holder.module)}
        >
          Open {holder.name}’s settings
        </Button>
      ) : null}
    </div>
  )
}
