import { together, type PageSays } from '../../src/shared/pageSpare.ts'
import type { FrameOrder } from './wake.ts'

/** How long a window gets to say whether a module's page may be loaded again: the page itself is asked there first. */
export const SPARE_ANSWER_MS = 4_000

type Send = (order: FrameOrder) => boolean | 'held'

/** What this asks of the desk (`Headers`), said here so that the desk may use this file and not the other way round. */
interface Windows {
  pages(hears: (page: string) => boolean): { page: string; kehikko: number }[]
  frame(page: string, order: Omit<FrameOrder, 'id' | 'page'>, send: Send, waitMs: number): Promise<{ says?: PageSays } | null>
}

/**
 * Whether a module's page may be loaded again now for an update, asked of every window
 * (`src/shared/pageSpare.ts`). A window that does not answer in time has it in use, and so does nobody
 * answering at all: this is asked of a module that is on screen.
 */
export async function pageSaysOf(held: Windows, deps: { hears(page: string): boolean; sendFrame?: Send }, module: string, waitMs = SPARE_ANSWER_MS): Promise<PageSays> {
  const send = deps.sendFrame
  const pages = send ? held.pages(deps.hears) : []
  if (!send || !pages.length) return 'in-use'
  const order = { module, do: 'spare', by: 'Kehikot', reason: 'an update of it is waiting' } as const
  const said = await Promise.all(pages.map(({ page, kehikko }) => held.frame(page, { ...order, kehikko }, send, waitMs)))
  return together(said.map((came) => came?.says ?? null))
}
