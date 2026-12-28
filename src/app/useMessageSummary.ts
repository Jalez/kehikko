import { useCallback, useEffect, useState } from 'react'
import { fetchMessages, onMessagesChanged, postMute } from '@/host/messagesClient.ts'

export function useMessageSummary(projectId: number | null) {
  /* "Messages to agents" off, per module in the open project (`host/messagesUse.ts`): read with the count. */
  const [messagesMuted, setMessagesMuted] = useState<ReadonlySet<string>>(() => new Set())
  const muteMessages = useCallback(
    (module: string, muted: boolean) => {
      if (projectId === null) return
      void postMute(projectId, module, muted).then((now) => now && setMessagesMuted(new Set(now)))
    },
    [projectId],
  )
  useEffect(() => {
    if (projectId === null) {
      setMessagesMuted(new Set())
      return
    }
    let cancelled = false
    const read = () =>
      void fetchMessages(projectId, 0).then((got) => {
        if (cancelled || !got) return
        setMessagesMuted((was) => (was.size === got.muted.length && got.muted.every((one) => was.has(one)) ? was : new Set(got.muted)))
      })
    read()
    const off = onMessagesChanged((project) => project === projectId && read())
    return () => {
      cancelled = true
      off()
    }
  }, [projectId])
  return { messagesMuted, muteMessages }
}
