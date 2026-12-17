import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import { fetchRestartMarks, onAgentRestartsChanged, restartMarkSeen } from '@/host/agentReloads.ts'
import { answerPress, type FrameOrder } from '@/host/canvasesClient.ts'
import type { FrameUses } from '@/host/frameUse.ts'
import { decide } from '@/host/pageLog.ts'
import type { Presence } from '@/host/registry.ts'
import { frameFocused } from '@/host/rowClicks.ts'
import { fullscreenElement } from '@/host/surface.ts'
import { askUnsaved, spareSays } from '@/host/unsaved.ts'
import { frameRefusal, NOTHING_RELOADED, type FrameFacts, type ReloadMark } from '@/shared/frameReload.ts'
import type { Headers } from '@/shared/header.ts'
import type { PageSays } from '@/shared/pageSpare.ts'

/** How long a reloaded page gets to answer before the agent is told it did not. */
export const PAGE_ANSWERS_MS = 10_000

/** What the page does with the mark of an agent's reload, per module: one page per module in a window. */
export type ReloadMarks = Readonly<Record<string, ReloadMark>>

export interface AgentReloadInputs {
  uses: FrameUses
  headersRef: { readonly current: Headers }
  byIdRef: { readonly current: ReadonlyMap<string, Presence> }
  /** The open kehikko as drawn, read at the moment of the order. */
  openRef: { readonly current: { id: number; placements: readonly { i: string; version?: string | null }[] } | null }
  /** The container shown large, if any. */
  expandedRef: { readonly current: { id: string } | null }
  setGenerations: Dispatch<SetStateAction<Record<string, number>>>
  /* Assigned here: an order about a frame, handed to this page by the stream. */
  framedRef: MutableRefObject<((order: FrameOrder) => void) | null>
}

/** What this page knows of a module's frame, right now. */
export function frameFacts(id: string, { uses, headersRef, expandedRef }: Pick<AgentReloadInputs, 'uses' | 'headersRef' | 'expandedRef'>): FrameFacts {
  const { framed, used, greeted } = uses.of(id)
  const full = fullscreenElement(document)
  return {
    framed,
    used,
    greeted,
    focused: frameFocused(document) === id && document.hasFocus(),
    large: expandedRef.current?.id === id || full?.closest?.('[data-frame]')?.getAttribute('data-frame') === id,
    running: (headersRef.current[id] ?? []).some((item) => item.kind === 'run' && item.state === 'busy'),
  }
}

/** Whether this window's page of a module may be loaded again now, for an update of it. */
function saysOf(id: string, inputs: Parameters<typeof frameFacts>[1]): Promise<PageSays> {
  const facts = () => ({
    ...frameFacts(id, inputs),
    sinceMs: inputs.uses.sinceMs(id),
    away: document.visibilityState !== 'visible' || !document.hasFocus(),
  })
  return spareSays(facts, () => askUnsaved(id))
}

/**
 * An agent's `reload_container`, carried out by this page.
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
    void (async () => {
      /* The host's own question, before an update: whatever kehikko this window shows, the frame may still stand. */
      if (order.do === 'spare') return answerPress(order.id, { ok: true, why: '', says: await saysOf(order.module, { uses, headersRef, expandedRef }) })
      const canvas = openRef.current
      const placement = canvas?.placements.find((one) => one.i === order.module)
      const name = byIdRef.current.get(order.module)?.name ?? order.module
      const frame = frameFacts(order.module, { uses, headersRef, expandedRef })
      const gone =
        !canvas || canvas.id !== order.kehikko
          ? `The page that was asked does not have kehikko ${order.kehikko} open any more.`
          : !placement
            ? `${order.module} is not on kehikko ${order.kehikko} any more.`
            : placement.version
              ? `${name} is pinned to a version there now.`
              : null
      if (gone !== null) return answerPress(order.id, { ok: false, why: `${gone} ${NOTHING_RELOADED}` })
      if (order.do === 'look') return answerPress(order.id, { ok: true, why: '', frame })
      const refused = frameRefusal(name, frame)
      if (refused !== null) return answerPress(order.id, { ok: false, why: `${refused} ${NOTHING_RELOADED}`, frame })

      const { by, reason } = order
      decide('press', `an agent reloads ${order.module} (${by}): ${reason}`)
      const began = performance.now()
      const answered = uses.nextAnswer(order.module, PAGE_ANSWERS_MS)
      setGenerations((was) => ({ ...was, [order.module]: (was[order.module] ?? 0) + 1 }))
      setMarks((was) => ({ ...was, [order.module]: { by, reason } }))
      const came = await answered
      const ms = Math.round(performance.now() - began)
      decide('press', `reload of ${order.module}: ${came ? `its page answered after ${ms} ms` : `its page has not answered after ${ms} ms`}`)
      return answerPress(order.id, { ok: true, why: '', frame, reloaded: { ms: came ? ms : null } })
    })()
  }

  return { reloadMarks: marks, clearReloadMark: clearMark }
}
