import { useEffect, useState } from 'react'
import type { ContextAgent } from 'kehikot-module-protocol'

import { fetchKehikkoSettings, onKehikkoSettingsChanged } from '@/host/kehikkoSettingsClient.ts'

/**
 * What `useKehikkoAgent` re-reads on, by value: which modules are placed (`placedIds`, one id a line) and how each
 * of those answers now, so an agent module that comes up and says how it spells a skill is read again. Pure.
 */
export function placedStanding(placedIds: string, presences: readonly { id: string; condition: string }[] | undefined): string {
  if (!placedIds) return ''
  const placed = new Set(placedIds.split('\n'))
  const standing = (presences ?? []).filter((one) => placed.has(one.id)).map((one) => `${one.id}:${one.condition}`)
  return `${placedIds}|${standing.sort().join(',')}`
}

/**
 * What the modules on the open kehikko are told of its agent (`context.agent`, protocol 2.148.0): the
 * server's answer (`agentOnWire` in `shared/kehikkoSettings.ts`), read when the open kehikko changes,
 * when what is placed on it or how those modules answer changes (`placed`, by value), and when the
 * person changes its settings on this page. Null with no kehikko open and before the first answer (a
 * module then shows both spellings); a read that fails leaves what is held. Kept by value, so an equal
 * answer is not a new context.
 */
export function useKehikkoAgent(kehikko: number | null, placed: string, space = ''): ContextAgent | null {
  const [result, setAgent] = useState<{ key: string; agent: ContextAgent | null } | null>(null)
  const key = JSON.stringify([kehikko, space])
  const [heard, setHeard] = useState(0)
  useEffect(() => onKehikkoSettingsChanged((changed) => (changed === kehikko ? setHeard((was) => was + 1) : undefined)), [kehikko])
  useEffect(() => {
    if (kehikko === null) {
      setAgent(null)
      return
    }
    const stop = new AbortController()
    fetchKehikkoSettings(kehikko, stop.signal, space).then(
      (answer) => setAgent((was) => (was?.key === key && JSON.stringify(was.agent) === JSON.stringify(answer.agent) ? was : { key, agent: answer.agent })),
      () => undefined,
    )
    return () => stop.abort()
  }, [kehikko, placed, heard, space])
  return result?.key === key ? result.agent : null
}
