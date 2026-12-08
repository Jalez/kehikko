import { useCallback, useMemo, useRef, useState } from 'react'

import { spaceOnWire, type Subject } from '@/host/context.ts'
import { keepInstanceView } from '@/host/instancesClient.ts'
import type { RegistryView } from '@/host/registry.ts'
import type { Placement } from '@/shared/canvases.ts'
import { instanceSlot, instanceSpaceOf, viewsChanged, withInstanceViews, type InstanceView } from '@/shared/instances.ts'

/**
 * Protocol 2.133.0: module instances belong to the space, not the kehikko (`shared/instances.ts`). The page
 * shows the kehikko's ARRANGEMENT with each container's VIEW — filters, scope, version, refresh — from the
 * space's instance of its module, and a change of a view is kept for that instance, so another kehikko in
 * the same space shows it the same. What a module kept (`state.set`) follows the same slot (`host/kept.ts`).
 */
export function useInstanceViews(projectId: number | null, subject: Subject, registry: RegistryView | null) {
  const space = useMemo(() => instanceSpaceOf({ space: spaceOnWire(subject) }), [subject])
  const slot = projectId === null ? null : instanceSlot(projectId, space)
  const [here, setHere] = useState<ReadonlyMap<string, InstanceView>>(() => new Map())
  const viewOf = useCallback(
    (module: string): InstanceView | null => {
      if (slot === null) return null
      return here.get(`${slot}|${module}`) ?? registry?.presences.find((one) => one.id === module)?.instances?.[slot]?.view ?? null
    },
    [slot, here, registry],
  )
  /** The placements of the open kehikko as this space shows them. */
  const shown = useCallback((placements: readonly Placement[]) => withInstanceViews(placements, viewOf), [viewOf])
  /* Read at the moment of a change, which may come from a callback made several renders ago. */
  const at = useRef({ projectId, space, slot })
  at.current = { projectId, space, slot }
  /** An arrangement changed from `before` to `after`: every view that changed is the space's instance's. */
  const changed = useCallback((before: readonly Placement[], after: readonly Placement[]) => {
    const { projectId: project, space: ids, slot: where } = at.current
    if (project === null || where === null) return
    const moved = viewsChanged(before, after)
    if (!moved.length) return
    setHere((was) => {
      const next = new Map(was)
      for (const { module, view } of moved) next.set(`${where}|${module}`, view)
      return next
    })
    for (const { module, view } of moved) void keepInstanceView(project, ids, module, view)
  }, [])
  return { slot, shown, changed }
}
