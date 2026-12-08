import { NO_SPACES, spaceKehikotFrom, withRemembered, type SpaceKehikot } from '../shared/spaceKehikot.ts'

/**
 * The page's copy of which kehikko each space uses (`shared/spaceKehikot.ts`), so a
 * switch to a space can open its kehikko in the same breath as the space — one switch, never the
 * space first and the kehikko after. The host keeps the truth (`server/projects/spaceKehikot.ts`);
 * this is what it last said, read again whenever this window comes back to the person, so that the
 * choice made in another window meanwhile is the one this one goes by, and whenever a project's spaces
 * change (a new space comes with its kehikko). Nothing here is written to the browser.
 */

let memory: SpaceKehikot = NO_SPACES

export const spaceKehikotNow = (): SpaceKehikot => memory

/**
 * Reads every project's memory. A host that cannot say leaves what is held: today's rule then stands.
 * With `withinMs`, done by then whatever the host does — the first kehikko of a load is not held
 * back by a convenience — and an answer that comes later is still taken.
 */
export async function loadSpaceKehikot(withinMs?: number): Promise<void> {
  const read = (async () => {
    try {
      const response = await globalThis.fetch('/host/space-kehikot', { cache: 'no-store' })
      const body = (await response.json()) as { ok?: boolean; remembered?: unknown }
      if (response.ok && body.ok) memory = spaceKehikotFrom(body.remembered)
    } catch {
      /* A convenience: with no answer a space opens as it did before. */
    }
  })()
  if (withinMs === undefined) return read
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([read, new Promise<void>((done) => (timer = setTimeout(done, withinMs)))])
  clearTimeout(timer)
}

/** A space's kehikko swapped: held at once, and told to the host when it is news. */
export function rememberSpaceKehikko(project: number, space: string, kehikko: string): void {
  const next = withRemembered(memory, project, space, kehikko)
  if (next === memory) return
  memory = next
  void globalThis
    .fetch('/host/space-kehikot', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project, space, kehikko }) })
    .catch(() => undefined)
}

/** For tests: a page that has heard nothing, or one that holds `held`. */
export function resetSpaceKehikot(held: SpaceKehikot = NO_SPACES): void {
  memory = held
}
