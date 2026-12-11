import { hostRead } from './hostRead.ts'
import type { OpenAt, Poke, WhatsNewAnswer } from '../shared/whatsNew.ts'

/** The page's requests about What's new, and opening it. The rules are `whatsNew.ts`. */

/**
 * What is installed, for the dialog. `fresh: false` shares the read that is out and keeps nothing; every other read
 * is the host's answer now — a poke, the dialog opened.
 */
export async function fetchWhatsNew(signal?: AbortSignal, fresh = true, module?: string): Promise<WhatsNewAnswer | null> {
  try {
    return await hostRead(
      module ? `whats-new:${module}` : 'whats-new',
      async () => {
        /* `module`: the one the host said moved; its copy alone is read, and its row alone is replaced (`withModule`). */
        const response = await fetch(module ? `/host/whats-new?${new URLSearchParams({ module })}` : '/host/whats-new', { cache: 'no-store' })
        /* An older host has no such route: nothing is shown. */
        if (!response.ok) return null
        const body = (await response.json()) as Partial<WhatsNewAnswer>
        return { modules: body.modules ?? [], updating: body.updating ?? [] }
      },
      { signal, fresh, keep: false },
    )
  } catch {
    return null
  }
}

const OPEN_WHATS_NEW = 'kehikot:open-whats-new'

const POKE = 'kehikot:whats-new-poke'

/** Open "What's new" now: Settings → About, the Updates menu, a Help menu; with `at`, at that row (a container's Help) or release (the Inbox). */
export function openWhatsNew(at?: OpenAt): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OPEN_WHATS_NEW, { detail: at ?? null }))
}

export function onOpenWhatsNew(then: (at: OpenAt | null) => void): () => void {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent).detail as OpenAt | null | undefined
    const optional = (value: unknown) => value === undefined || typeof value === 'string'
    then(detail && typeof detail.item === 'string' && optional(detail.tag) && optional(detail.login) ? detail : null)
  }
  window.addEventListener(OPEN_WHATS_NEW, listener)
  return () => window.removeEventListener(OPEN_WHATS_NEW, listener)
}

/** The Updates menu: a module's update landed, or failed — an open dialog reads that module again. */
export function pokeWhatsNew(poke: Poke): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(POKE, { detail: poke }))
}

export function onPoke(then: (poke: Poke) => void): () => void {
  const listener = (event: Event) => then((event as CustomEvent).detail as Poke)
  window.addEventListener(POKE, listener)
  return () => window.removeEventListener(POKE, listener)
}
