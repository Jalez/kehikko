import { useCallback, useEffect, useState } from 'react'
import { fetchMessages, onMessagesChanged, postMute } from '@/host/messagesClient.ts'

export function useMessageSummary(projectId: number | null) {
  /* Whether the open project has messages between agent sessions (protocol 2.41.0): the Inbox's
     control is then there to reach them, even with nothing else in it. */
  const [unanswered, setUnanswered] = useState({ project: 0, count: 0 })
  const [, setMessageCount] = useState(0)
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
      setMessageCount(0)
      setMessagesMuted(new Set())
      return
    }
    let cancelled = false
    const read = () =>
      void fetchMessages(projectId, 0).then((got) => {
        if (cancelled || !got) return
        setMessageCount(got.count)
        const count = got.delivery?.filter((item) => item.open).length ?? 0
        setUnanswered((was) => (was.project === projectId && was.count === count ? was : { project: projectId, count }))
        setMessagesMuted((was) => (was.size === got.muted.length && got.muted.every((one) => was.has(one)) ? was : new Set(got.muted)))
      })
    read()
    const off = onMessagesChanged((project) => project === projectId && read())
    return () => {
      cancelled = true
      off()
    }
  }, [projectId])
  return { messagesMuted, muteMessages, unanswered: unanswered.project === projectId ? unanswered.count : 0 }
}
