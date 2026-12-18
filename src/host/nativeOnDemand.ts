import type { nativeViews } from './nativeViews.ts'
import { refusedInTheView } from './refusedInTheView.ts'

/** Only a granted native request needs the desktop layer. A reload can beat the import. */
export function nativeOnDemand(frame: HTMLIFrameElement): ReturnType<typeof nativeViews> {
  let views: ReturnType<typeof nativeViews> | undefined
  let generation = 0
  return {
    async request(method, params) {
      if (!views) {
        if (!('__TAURI_INTERNALS__' in window)) return refusedInTheView(method)
        const document = generation
        try {
          const { nativeFrame } = await import('./nativeLayer.ts')
          if (document !== generation) return refusedInTheView(method)
          views ??= nativeFrame(frame)
        } catch {
          return refusedInTheView(method)
        }
      }
      return views.request(method, params)
    },
    reset() {
      generation++
      views?.reset()
    },
  }
}

export function answerOptional(method: string, params: unknown, fallback: unknown, native?: ReturnType<typeof nativeViews> | null) {
  return native && method.startsWith('view.native.') ? native.request(method, params) : fallback
}
