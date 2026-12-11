import { LIMITS } from 'kehikot-module-protocol'

import { NumberRow, SwitchRow } from './settingsKit.tsx'
import type { ParentChange, ParentSettings } from '@/shared/orchestrator.ts'

/**
 * Project settings › Sub-space runs: how many messages one conversation may send a minute and an hour (`send_message`,
 * Jalez/kehikko#776) — Off, or any whole number from 1, with no fixed most (#741). The person's only: a change is the
 * parents settings route, page-only. A host from before sends none, and nothing is drawn.
 */

export const MESSAGE_LIMIT_WORDS = {
  messagesPerMinute: { per: 'minute', label: 'Messages a minute', default: LIMITS.MESSAGES_PER_MINUTE },
  messagesPerHour: { per: 'hour', label: 'Messages an hour', default: LIMITS.MESSAGES_PER_HOUR },
} as const

type Which = keyof typeof MESSAGE_LIMIT_WORDS

/** What the person typed, read: a whole number from 1, or why not. No fixed most. */
export function messageLimitRead(which: Which, text: string): { ok: true; value: number } | { ok: false; why: string } {
  const said = text.trim()
  const label = MESSAGE_LIMIT_WORDS[which].label
  if (!/^\d+$/.test(said)) return { ok: false, why: `${label}: ${said ? `${said} is not a whole number` : 'type a whole number'}; or turn the limit off. It is still what it was.` }
  const value = Number(said)
  if (!Number.isSafeInteger(value) || value < 1) return { ok: false, why: `${label}: it is at least 1; turn the limit off for none. It is still what it was.` }
  return { ok: true, value }
}

/** The two limits, each a switch (on: limited) and, while on, its number. */
export function MessageLimits({ settings, save, trouble }: { settings: ParentSettings; save(change: ParentChange): void; trouble(why: string | null): void }) {
  if (settings.messagesPerMinute === undefined && settings.messagesPerHour === undefined) return null
  return (
    <>
      {(Object.keys(MESSAGE_LIMIT_WORDS) as Which[]).map((which) => {
        const words = MESSAGE_LIMIT_WORDS[which]
        const value = settings[which] ?? null
        return (
          <div key={which} data-message-limit={which}>
            <SwitchRow
              label={`Limit messages a ${words.per}`}
              description={`From each conversation to the others (send_message). Off: no limit. On, ${words.default} unless you change it, with no most; a send past it is refused, and its conversation is told when the next one will go through.`}
              checked={value !== null}
              onChange={(on) => save({ [which]: on ? words.default : null })}
              switchAttrs={{ 'data-message-limit-switch': which }}
            />
            {value !== null ? (
              <NumberRow
                label={words.label}
                description={`At most this many from one conversation in a ${words.per}.`}
                value={value}
                bounds={{ min: 1, max: Number.MAX_SAFE_INTEGER }}
                read={(text) => {
                  const got = messageLimitRead(which, text)
                  trouble(got.ok ? null : got.why)
                  return got.ok ? got.value : null
                }}
                onChange={(next) => save({ [which]: next })}
                inputAttrs={{ 'data-message-limit-count': which }}
              />
            ) : null}
          </div>
        )
      })}
    </>
  )
}
