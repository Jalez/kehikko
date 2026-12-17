import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react'
import { fetchRestartMarks, onAgentRestartsChanged, restartMarkSeen } from '@/host/agentReloads.ts'
import { answerPress, type FrameOrder } from '@/host/canvasesClient.ts'
import { NOTHING_RELOADED } from '@/shared/frameReload.ts'
import type { FrameOrderInputs, ReloadMarks } from './frameOrder.ts'

export interface AgentReloadInputs extends FrameOrderInputs {
  /* Assigned here: an order about a frame, handed to this page by the stream. */
  framedRef: MutableRefObject<((order: FrameOrder) => void) | null>
}

/**
 * An agent's `reload_container`, carried out by this page (`frameOrder.ts`).
 *
 * The door is on the server and the frame is here, so the server hands the order to the one page it
 * chose (`Wakes.frame`) and waits for its answer, as for a press (`useHeaderPresses`). `look` says
 * what this page knows of the frame and does nothing; `reload` judges that again, at the moment of
 * doing, and gives the frame a new document (`Framing.generation`): what the server knew a moment
 * ago may not be so any more, and the person may have gone into the page meanwhile.
 *
 * The container is marked with who and why until the person takes the mark away. The marks of an
 * agent's restart of a module (`restart_module`) are the host's, read from it whenever it says they
 * changed, and taken off there, so every window loses one at the person's press; a reload made in this
 * window stands over one.
 */
export function useAgentReloads({ uses, headersRef, byIdRef, openRef, expandedRef, setGenerations, framedRef }: AgentReloadInputs) {
  const [own, setMarks] = useState<ReloadMarks>({})
  const [restarted, setRestarted] = useState<ReloadMarks>({})
  useEffect(() => {
    let live = true
    const read = () =>
      void fetchRestartMarks().then((marks) => {
        if (live && marks) setRestarted(marks)
      })
    read()
    const stop = onAgentRestartsChanged(read)
    return () => {
      live = false
      stop()
    }
  }, [])
  /* One object until a mark changes: the containers read it, and are drawn again only then (`CanvasGrid.tsx`). */
  const marks: ReloadMarks = useMemo(() => ({ ...restarted, ...own }), [restarted, own])
  const restartedRef = useRef(restarted)
  restartedRef.current = restarted
  const clearMark = useCallback((id: string) => {
    const mark = restartedRef.current[id]
    if (mark?.id !== undefined) void restartMarkSeen(mark.id)
    setMarks((was) => {
      if (!(id in was)) return was
      const { [id]: _gone, ...rest } = was
      return rest
    })
    setRestarted((was) => {
      if (!(id in was)) return was
      const { [id]: _gone, ...rest } = was
      return rest
    })
  }, [])
  const made = useRef<string[]>([])

  framedRef.current = (order) => {
    /* A page mid-reconnect hears an order on both its streams. One reload. */
    if (made.current.includes(order.id)) return
    made.current = [...made.current.slice(-31), order.id]
    /* Rare, so what carries it out is fetched with the first order and not with the page. */
    void import('./frameOrder.ts').then(
      (code) => code.carryOut(order, { uses, headersRef, byIdRef, openRef, expandedRef, setGenerations, setMarks }),
      () => answerPress(order.id, { ok: false, why: `The page could not fetch what it needs for this. ${NOTHING_RELOADED}` }),
    )
  }

  return { reloadMarks: marks, clearReloadMark: clearMark }
}
