import type { InstanceView } from '../shared/instances.ts'

/**
 * Keep how the person set up a module's container in a space (protocol 2.133.0): the space's instance of
 * it, so another kehikko in that space shows it the same (`server/projects/instanceState.ts`). Fire and
 * forget, like the canvas writer's arrangement: what is on screen already says it, and a failed write is
 * only the next kehikko in this space not knowing it.
 */
export async function keepInstanceView(project: number, space: readonly string[], module: string, view: InstanceView): Promise<boolean> {
  try {
    const response = await fetch('/host/instance-view', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ project, space, module, view }),
    })
    return response.ok
  } catch {
    return false
  }
}
