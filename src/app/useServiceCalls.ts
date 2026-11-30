import { useRef, useState, type MutableRefObject } from 'react'

import type { CanvasControls } from '@/host/ask.ts'
import type { StandingAt } from '@/host/adoptClient.ts'
import type { Framing } from '@/host/framing.ts'
import { framePresses, letGoOfFrame } from '@/host/gesture.ts'
import { SERVICE_CALL_PAGE_SAYS, ServiceCallDoor, type AskedFrom, type Asking } from '@/host/serviceCalls.ts'
import { fetchOffer } from '@/host/serviceCallsClient.ts'

/**
 * A module's page calling another module's service, as the page wires it (`host/serviceCalls.ts`): where
 * the frame that asks stands now, and the dialog while one is open. Made once, like `controls`; what it
 * reads of the page it reads when a call arrives.
 */
export interface ServiceCallInputs {
  callServiceRef: MutableRefObject<NonNullable<CanvasControls['callService']>>
  project: { id: number; uid?: string | null } | null
  /** The open kehikko. */
  open: { key?: string | null } | null | undefined
  /** The place the person stands at, which an unpinned frame is told too. */
  from: StandingAt
  framings: readonly Framing[]
  /** The host's other questions: each null while it is not asked. */
  others: readonly unknown[]
}

type Stands = Parameters<NonNullable<CanvasControls['callService']>>[3]

export function useServiceCalls(inputs: ServiceCallInputs) {
  const [asking, setAsking] = useState<Asking | null>(null)
  const now = useRef(inputs)
  now.current = inputs
  const stands = useRef<{ of: string; at: Stands } | null>(null)
  const door = useRef<ServiceCallDoor | null>(null)
  door.current ??= new ServiceCallDoor({
    here: (module) => hereOf(now.current, module, stands.current?.of === module ? stands.current.at : null),
    offer: fetchOffer,
    show: setAsking,
    sawPress: (module) => framePresses.freshFor(module),
    letGo: (module) => void letGoOfFrame(document, module),
  })
  inputs.callServiceRef.current = (from, params, pressed, at) => {
    stands.current = { of: from, at }
    return door.current!.call(from, params, pressed)
  }
  return { asking, closed: (module: string, dismissed: boolean) => door.current!.closed(module, dismissed) }
}

/** Where the frame that asks stands, or why it cannot ask from there. Exported for the test. */
export function hereOf(page: Omit<ServiceCallInputs, 'callServiceRef'>, module: string, at: Stands): AskedFrom {
  if (!page.project) return { why: SERVICE_CALL_PAGE_SAYS.noProject }
  if (!page.framings.some((one) => one.module.id === module && one.shown && !one.away)) return { why: SERVICE_CALL_PAGE_SAYS.notHere }
  /* A pinned frame stands where it was pinned: in another project it is not this one's to start work in. */
  if (at?.pinned && at.projectId && page.project.uid && at.projectId !== page.project.uid) return { why: SERVICE_CALL_PAGE_SAYS.pinned }
  const from: StandingAt = at?.pinned ? { epic: at.epic, parts: at.parts, ...(at.space ? { space: at.space } : {}) } : page.from
  return { project: page.project.id, kehikko: page.open?.key ?? null, from, busy: page.others.some((one) => one !== null) }
}
