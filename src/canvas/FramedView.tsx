import { useEffect, useRef } from 'react'
import type { ModuleContext } from 'kehikot-module-protocol'

import { makeAsk, type CanvasControls } from '@/host/ask.ts'
import { readableBy } from '@/host/context.ts'
import { Conversation, type Ask, type ConversationWatcher } from '@/host/conversation.ts'
import { speaksLanding, waitForLanding, type Captured, type GoneTo } from '@/host/goToIt.ts'
import type { FramedModule } from '@/host/registry.ts'
import { answeredFor } from '@/shared/division.ts'

/**
 * One agent module's `agent.tasks` view, framed OUTSIDE a container (protocol 2.121.0): in the Spaces Map's side
 * panel and in the adoption dialog. Unlike the address-only frame it replaces, the page is GREETED as a real protocol
 * conversation (`Conversation`), on every load, with the canvas's context and what this host answers it — so it gets
 * its theme, takes its `ready`, and can hear `kehikot.opened`.
 *
 * Landing (`land`): when the session waits for the person, the host captures its open entries at the moment the
 * frame is made, sends `kehikot.opened` with a fresh `go` once the page answered its greeting, and reuses
 * `waitForLanding`: only those captured entries are put away, only once the page said it landed
 * (or said nothing, a page before 2.120.0); `none`, or a frame taken away before it answered, clears nothing. The
 * landing is made INSIDE the effect, so a remount (StrictMode) cancels the old token and sends a new one.
 *
 * Nothing here is kept: the module owns the conversation. A frame hidden (`hidden`) is kept warm, not re-greeted.
 */

/** What a waiting session's frame lands on: the entry Go to it would, what was captured of its conversation, and who puts it away. */
export interface FramedLanding {
  item: string
  keys: readonly Captured[]
  clear(keys: readonly Captured[]): void
  /** Told where it landed; for the tests, and the panel's own line. */
  done?(gone: GoneTo): void
}

/** A conversation watcher for a frame with no container: no header, filters, height or cover to draw. */
export function bareWatcher(onReady?: () => void, onSilent?: (line: string) => void): ConversationWatcher {
  return {
    ready: () => onReady?.(),
    silent: (line) => onSilent?.(line),
    fault: () => undefined,
    height: () => undefined,
    filters: () => undefined,
    clearable: () => undefined,
    refreshable: () => undefined,
    header: () => undefined,
  }
}

export interface FramedViewProps {
  framed: Pick<FramedModule, 'id' | 'name' | 'entry' | 'declares' | 'build'>
  /** The view's address on the module's origin (`viewAddress`), themed. */
  src: string
  title: string
  context: ModuleContext
  /** How the page's questions are answered: the canvas's controls (`makeAsk`), or an ask of a test's own. */
  canvas?: CanvasControls | null
  ask?: Ask
  land?: FramedLanding | null
  hidden?: boolean
  className?: string
  /** `data-*` marks of the caller's own on the frame. */
  marks?: Record<`data-${string}`, string>
  onReady?(): void
  onSilent?(line: string): void
}

/** Refused, for a frame shown with no canvas to answer for it. */
const noCanvas: Ask = async () => ({ ok: false, error: { code: 'failed', message: 'This view is shown outside a kehikko, and is answered nothing here.' } }) as never

export function FramedView({ framed, src, title, context, canvas = null, ask, land = null, hidden = false, className, marks, onReady, onSilent }: FramedViewProps) {
  const frameRef = useRef<HTMLIFrameElement>(null)
  /* Read at each load and call, never dependencies: a new context or a new list must not reload the page. */
  const contextRef = useRef(context)
  contextRef.current = context
  const usesRef = useRef(framed.declares.uses)
  usesRef.current = framed.declares.uses
  const canvasRef = useRef(canvas)
  canvasRef.current = canvas
  const askRef = useRef(ask)
  askRef.current = ask
  const landRef = useRef(land)
  landRef.current = land
  const readyRef = useRef(onReady)
  readyRef.current = onReady
  const silentRef = useRef(onSilent)
  silentRef.current = onSilent
  const storage = framed.declares.storage
  const origin = storage ? new URL(framed.entry).origin : null
  const builtWith = framed.build?.protocol ?? null

  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const viaCanvas: Ask = (method, params, how) => {
      const controls = canvasRef.current
      if (!controls) return noCanvas(method, params, how)
      return makeAsk(framed.id, controls, (capability) => usesRef.current.includes(capability))(method, params, how)
    }
    /* The one Go to it of this frame: a fresh token, the entries captured when the frame was made, sent once the page
       answered its greeting — `waitForLanding`'s wait is for a page that heard it, not for one still loading. */
    const want = landRef.current
    let landing: ReturnType<typeof waitForLanding> | null = null
    const ready = () => {
      if (want && !landing) {
        landing = waitForLanding(want.keys, (keys) => want.clear(keys), (gone) => want.done?.(gone), undefined, undefined, speaksLanding(builtWith))
        conversation.sendOpened(want.item, landing)
      }
      readyRef.current?.()
    }
    const conversation = new Conversation(
      frame,
      framed.id,
      origin,
      (method, params, how) => (askRef.current ?? viaCanvas)(method, params, how),
      bareWatcher(ready, (line) => silentRef.current?.(line)),
      { name: framed.name, entry: framed.entry },
    )
    const onMessage = (event: MessageEvent) => void conversation.receive(event)
    window.addEventListener('message', onMessage)
    const onLoad = () => {
      const uses = usesRef.current
      conversation.greet(readableBy(contextRef.current, builtWith), null, Array.isArray(uses) ? answeredFor(uses) : null)
    }
    frame.addEventListener('load', onLoad)
    return () => {
      ;(landing as ReturnType<typeof waitForLanding> | null)?.cancel()
      frame.removeEventListener('load', onLoad)
      window.removeEventListener('message', onMessage)
      conversation.close()
    }
  }, [framed.id, framed.name, framed.entry, origin, builtWith, src])

  return (
    <iframe
      ref={frameRef}
      title={title}
      src={src}
      hidden={hidden}
      sandbox={storage ? 'allow-scripts allow-forms allow-popups allow-same-origin' : 'allow-scripts allow-forms allow-popups'}
      className={className ?? 'bg-card h-full w-full rounded-md border'}
      data-framed-view={framed.id}
      data-framed-hidden={hidden || undefined}
      {...marks}
    />
  )
}
