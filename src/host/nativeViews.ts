import { nativeOpenParams, nativeOpenResult, nativePlaceParams, nativeCloseParams, type NativeRect } from 'kehikot-module-protocol'
import { refusedInTheView } from './refusedInTheView.ts'

export type Invoke = (command: string, args: Record<string, unknown>) => Promise<unknown>
export interface Placement {
  place(rect: NativeRect, shown: boolean): Promise<void>
  stop(): void
}
type Track = (surface: string, invoke: Invoke, lost: () => void) => Placement

/** A registry belongs to one frame. A reload also invalidates opens still in flight. */
export function nativeViews(invoke: Invoke | undefined, track: Track) {
  const owned = new Map<string, Placement>()
  let generation = 0

  async function close(surface: string) {
    owned.get(surface)?.stop()
    owned.delete(surface)
    try { await invoke?.('native_close', { surface }) } catch { /* The shell may already be gone. */ }
  }

  async function request(method: string, params: unknown) {
    const fallback = refusedInTheView(method)
    if (!invoke) return fallback
    if (method === 'view.native.open') {
      const input = nativeOpenParams.safeParse(params)
      if (!input.success) return fallback
      const document = generation
      let surface: string | undefined
      try {
        const raw = await invoke('native_open', {}) as { surface?: string; devtools?: string }
        if (typeof raw.surface === 'string') surface = raw.surface
        const opened = nativeOpenResult.parse({ surface, devtools: raw.devtools, outcome: 'opened' })
        if (!surface || document !== generation) throw new Error()
        const id = surface
        const view = track(id, invoke, () => { if (owned.get(id) === view) void close(id) })
        owned.set(id, view)
        await view.place(input.data.rect, true)
        if (owned.get(id) !== view) return fallback
        if (input.data.url !== 'about:blank') await navigate(opened.devtools!, input.data.url)
        return owned.get(id) === view ? opened : fallback
      } catch {
        if (surface) await close(surface)
        return fallback
      }
    }
    if (method === 'view.native.place') {
      const input = nativePlaceParams.safeParse(params)
      if (!input.success) return fallback
      const { surface, rect, shown } = input.data
      const view = owned.get(surface)
      if (!view) return fallback
      try {
        await view.place(rect, shown)
        return owned.get(surface) === view ? { outcome: 'placed' } : fallback
      } catch {
        if (owned.get(surface) === view) await close(surface)
        return fallback
      }
    }
    const input = nativeCloseParams.safeParse(params)
    if (!input.success || !owned.has(input.data.surface)) return fallback
    const { surface } = input.data
    await close(surface)
    return { outcome: 'closed' }
  }

  return {
    request,
    reset() {
      generation++
      for (const id of owned.keys()) void close(id)
    },
  }
}

/** Desktop starts at about:blank. Release its single client socket before handing it to the module. */
function navigate(endpoint: string, url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(endpoint)
    const timer = setTimeout(() => finish(false), 8000)
    function finish(ok: boolean) {
      clearTimeout(timer)
      socket.onclose = null
      socket.close()
      if (ok) resolve()
      else reject()
    }
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method: 'Page.navigate', params: { url } }))
    socket.onclose = socket.onerror = () => finish(false)
    socket.onmessage = ({ data }) => {
      try {
        const reply = JSON.parse(data)
        if (reply.id === 1) finish(!!reply.result && !reply.result.errorText)
      } catch { finish(false) }
    }
  })
}

export function answerOptional(method: string, params: unknown, fallback: unknown, native?: ReturnType<typeof nativeViews> | null) {
  return native && method.startsWith('view.native.') ? native.request(method, params) : fallback
}
