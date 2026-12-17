import type { Dispatch, SetStateAction } from 'react'
import { answerPress, type FrameOrder } from '@/host/canvasesClient.ts'
import type { FrameUses } from '@/host/frameUse.ts'
import { decide } from '@/host/pageLog.ts'
import type { Presence } from '@/host/registry.ts'
import { frameFocused } from '@/host/rowClicks.ts'
import { fullscreenElement } from '@/host/surface.ts'
import { spareOf } from '@/host/unsaved.ts'
import { frameRefusal, NOTHING_RELOADED, type FrameFacts, type ReloadMark } from '@/shared/frameReload.ts'
import type { Headers } from '@/shared/header.ts'

/*
 * What this page does with an order about a module's frame (`useAgentReloads.ts`, which fetches this
 * file with the first one: none of it is needed to draw the page).
 */

/** What the page does with the mark of an agent's reload, per module: one page per module in a window. */
export type ReloadMarks = Readonly<Record<string, ReloadMark>>

/** What an order is judged by and carried out with. */
export interface FrameOrderInputs {
  uses: FrameUses
  headersRef: { readonly current: Headers }
  byIdRef: { readonly current: ReadonlyMap<string, Presence> }
  /** The open kehikko as drawn, read at the moment of the order. */
  openRef: { readonly current: { id: number; placements: readonly { i: string; version?: string | null }[] } | null }
  /** The container shown large, if any. */
  expandedRef: { readonly current: { id: string } | null }
  setGenerations: Dispatch<SetStateAction<Record<string, number>>>
}

/** How long a reloaded page gets to answer before the agent is told it did not. */
export const PAGE_ANSWERS_MS = 10_000

/** What this page knows of a module's frame, right now. */
function frameFacts(id: string, { uses, headersRef, expandedRef }: Pick<FrameOrderInputs, 'uses' | 'headersRef' | 'expandedRef'>): FrameFacts {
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

/** Answer the order, and reload the page when it asks for that and nothing is lost by it. */
export async function carryOut(order: FrameOrder, inputs: FrameOrderInputs & { setMarks: Dispatch<SetStateAction<ReloadMarks>> }): Promise<void> {
  const { uses, byIdRef, openRef, setGenerations, setMarks } = inputs
  /* The host's own question, before an update: whatever kehikko this window shows, the frame may still stand. */
  if (order.do === 'spare') return answerPress(order.id, { ok: true, why: '', says: await spareOf(order.module, () => ({ ...frameFacts(order.module, inputs), sinceMs: uses.sinceMs(order.module) })) })
  const canvas = openRef.current
  const placement = canvas?.placements.find((one) => one.i === order.module)
  const name = byIdRef.current.get(order.module)?.name ?? order.module
  const frame = frameFacts(order.module, inputs)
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
}
