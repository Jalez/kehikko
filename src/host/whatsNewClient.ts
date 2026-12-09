import { hostRead } from './hostRead.ts'
import { recordSchema, type OpenAt, type Poke, type WhatsNewAnswer, type WhatsNewEdit, type WhatsNewRecord } from '../shared/whatsNew.ts'

/** The page's requests about What's new, and opening it. The rules are `whatsNew.ts`. */

/**
 * What is new. `fresh: false` shares the read that is out (StrictMode asks twice at load) and
 * keeps nothing; every other read is the host's answer now — a poke, the dialog opened.
 */
export async function fetchWhatsNew(signal?: AbortSignal, fresh = true, module?: string): Promise<WhatsNewAnswer | null> {
  try {
    return await hostRead(
      module ? `whats-new:${module}` : 'whats-new',
      async () => {
        /* `module`: the one the host said moved; its copy alone is read, and its row alone is replaced (`withModule`). */
        const response = await fetch(module ? `/host/whats-new?${new URLSearchParams({ module })}` : '/host/whats-new', { cache: 'no-store' })
        /* An older host has no such route: nothing is shown by itself. */
        if (!response.ok) return null
        const body = (await response.json()) as WhatsNewAnswer
        return {
          record: body.record ? recordSchema.parse(body.record) : null,
          modules: body.modules ?? [],
          updating: body.updating ?? [],
          notes: Array.isArray(body.notes) ? body.notes.filter((one) => typeof one === 'string') : [],
          auto: Array.isArray(body.auto) ? body.auto.filter((one) => typeof one === 'string') : [],
        }
      },
      { signal, fresh, keep: false },
    )
  } catch {
    return null
  }
}

/** The setting alone: true unless the person turned it off. */
export async function fetchShowSetting(signal?: AbortSignal): Promise<boolean | null> {
  try {
    const response = await fetch('/host/whats-new?only=record', { signal, cache: 'no-store' })
    if (!response.ok) return null
    const body = (await response.json()) as { record?: unknown }
    return body.record ? recordSchema.parse(body.record).show : true
  } catch {
    return null
  }
}

export async function postWhatsNew(edit: WhatsNewEdit): Promise<WhatsNewRecord | null> {
  try {
    const response = await fetch('/host/whats-new', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(edit),
    })
    if (!response.ok) return null
    const body = (await response.json()) as { record?: unknown }
    return body.record ? recordSchema.parse(body.record) : null
  } catch {
    return null
  }
}

const OPEN_WHATS_NEW = 'kehikot:open-whats-new'

const POKE = 'kehikot:whats-new-poke'

const SHOW_CHANGED = 'kehikot:whats-new-show'

/** Open "What's new" now, on demand: Settings → About, the Updates menu, a Help menu; with `at`, at that row (a container's Help) or release (the Inbox). */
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

/** The Updates menu: a module's update landed, or failed. */
export function pokeWhatsNew(poke: Poke): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(POKE, { detail: poke }))
}

export function onPoke(then: (poke: Poke) => void): () => void {
  const listener = (event: Event) => then((event as CustomEvent).detail as Poke)
  window.addEventListener(POKE, listener)
  return () => window.removeEventListener(POKE, listener)
}

/** The setting changed (Settings' switch, the dialog's checkbox): whoever shows it reads it again. */
export function announceShow(show: boolean): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(SHOW_CHANGED, { detail: show }))
}

export function onShowChanged(then: (show: boolean) => void): () => void {
  const listener = (event: Event) => then((event as CustomEvent).detail === true)
  window.addEventListener(SHOW_CHANGED, listener)
  return () => window.removeEventListener(SHOW_CHANGED, listener)
}

/** The Updates menu's notes for a module were read: `from` the installed release, `to` the newest shown. */
export function readInUpdates(module: string, from: string | null, to: string): void {
  void postWhatsNew({ read: { module, from, to } })
}
