import { MESSAGE, PROTOCOL, unsavedResultSchema } from 'kehikot-module-protocol'
import { inUse, pageSays, UNSAVED_ANSWER_MS, type PageSays, type SpareFacts } from '../shared/pageSpare.ts'

/** The frame of a module's page in this document. */
function frameOf(id: string): HTMLIFrameElement | null {
  for (const box of document.querySelectorAll('[data-frame]')) {
    if (box.getAttribute('data-frame') === id) {
      const frame = box.querySelector('iframe')
      if (frame) return frame
    }
  }
  return null
}

/**
 * Ask a module's page whether loading it again would lose anything (`kehikot.unsaved`, protocol 2.196.0):
 * null when it does not say in time, which a page before 2.196.0 never does. The question carries an id
 * and nothing else, so it needs no origin; the answer counts only from that frame's own window.
 */
export function askUnsaved(id: string, waitMs = UNSAVED_ANSWER_MS): Promise<boolean | null> {
  const page = frameOf(id)?.contentWindow
  if (!page) return Promise.resolve(null)
  const asked = crypto.randomUUID()
  return new Promise((resolve) => {
    const done = (unsaved: boolean | null) => {
      clearTimeout(timer)
      window.removeEventListener('message', heard)
      resolve(unsaved)
    }
    const heard = (event: MessageEvent) => {
      if (event.source !== page) return
      const said = unsavedResultSchema.safeParse(event.data)
      if (said.success && said.data.id === asked) done(said.data.unsaved)
    }
    const timer = setTimeout(() => done(null), waitMs)
    window.addEventListener('message', heard)
    page.postMessage({ type: MESSAGE.UNSAVED, protocol: PROTOCOL, id: asked }, '*')
  })
}

/** Whether this window's page of a module may be loaded again now. The facts are read again once the page has answered: the person may have gone into it. */
export async function spareSays(facts: () => Omit<SpareFacts, 'unsaved'>, ask: () => Promise<boolean | null>): Promise<PageSays> {
  const before = facts()
  if (!before.framed) return 'spare'
  if (inUse(before)) return 'in-use'
  const unsaved = before.greeted ? await ask() : null
  return pageSays({ ...facts(), unsaved })
}

/** The same for a module of this window, its page asked and the window looked at. */
export function spareOf(id: string, facts: () => Omit<SpareFacts, 'unsaved' | 'away'>): Promise<PageSays> {
  return spareSays(
    () => ({ ...facts(), away: document.visibilityState !== 'visible' || !document.hasFocus() }),
    () => askUnsaved(id),
  )
}
