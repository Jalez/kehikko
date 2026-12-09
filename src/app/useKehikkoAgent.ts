import { useEffect, useState } from 'react'
import type { ContextAgent } from 'kehikot-module-protocol'

import { fetchKehikkoSettings, onKehikkoSettingsChanged } from '@/host/kehikkoSettingsClient.ts'

/**
 * What the modules on the open kehikko are told of its agent (`context.agent`, protocol 2.148.0): the
 * server's answer (`agentOnWire` in `shared/kehikkoSettings.ts`), read when the open kehikko changes,
 * when what is placed on it or how those modules answer changes (`placed`, by value), and when the
 * person changes its settings on this page. Null with no kehikko open and before the first answer (a
 * module then shows both spellings); a read that fails leaves what is held. Kept by value, so an equal
 * answer is not a new context.
 */
export function useKehikkoAgent(kehikko: number | null, placed: string): ContextAgent | null {
  const [agent, setAgent] = useState<ContextAgent | null>(null)
  const [heard, setHeard] = useState(0)
  useEffect(() => onKehikkoSettingsChanged((changed) => (changed === kehikko ? setHeard((was) => was + 1) : undefined)), [kehikko])
  useEffect(() => {
    if (kehikko === null) {
      setAgent(null)
      return
    }
    const stop = new AbortController()
    fetchKehikkoSettings(kehikko, stop.signal).then(
      (answer) => setAgent((was) => (JSON.stringify(was) === JSON.stringify(answer.agent) ? was : answer.agent)),
      () => undefined,
    )
    return () => stop.abort()
  }, [kehikko, placed, heard])
  return agent
}
