import { together, type PageSays } from '../../src/shared/pageSpare.ts'
import type { Headers, HeadersDeps } from './headers.ts'

/** How long a window gets to say whether a module's page may be loaded again: the page itself is asked there first. */
export const SPARE_ANSWER_MS = 4_000

/**
 * Whether a module's page may be loaded again now for an update, asked of every window
 * (`src/shared/pageSpare.ts`). A window that does not answer in time has it in use, and so does nobody
 * answering at all: this is asked of a module that is on screen.
 */
export async function pageSaysOf(held: Pick<Headers, 'pages' | 'frame'>, deps: Pick<HeadersDeps, 'hears' | 'sendFrame'>, module: string, waitMs = SPARE_ANSWER_MS): Promise<PageSays> {
  const send = deps.sendFrame
  const pages = send ? held.pages(deps.hears) : []
  if (!send || !pages.length) return 'in-use'
  const order = { module, do: 'spare', by: 'Kehikot', reason: 'an update of it is waiting' } as const
  const said = await Promise.all(pages.map(({ page, kehikko }) => held.frame(page, { ...order, kehikko }, send, waitMs)))
  return together(said.map((came) => came?.says ?? null))
}
