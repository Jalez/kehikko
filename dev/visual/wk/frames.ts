/**
 * The host page's one page, driven by dev/visual/wk/probe.swift: placed, sized and hidden by the host's own rule
 * (`keeper`, `boxStyle`, `seenStyle` from `src/host/frameBox.ts`), as `FrameBox` does it. Built with
 * `bun build dev/visual/wk/frames.ts --outdir dev/visual/wk/out` (CI only).
 *
 *   probe.place(rect | null, seen)   the container's body as `rects.ts` measured it (null: not on screen), and seen
 *   probe.set(style)                 past the rule, to show the fault: properties of the wrapper set by hand
 *   probe.tell(message)              `{ probe: 'scroll' | 'by' | 'where', top }` to the page (see module.html)
 *
 * `?module=` is the page; `?speaks=fixture` when it is a module's fixture page, which hears `{ fixture: ... }` and
 * has no `by` (it is sent as a `scroll` from where the page last said it stood).
 */
import { boxStyle, keeper, seenStyle } from '../../../src/host/frameBox.ts'
import type { Rect } from '../../../src/host/framing.ts'

const params = new URLSearchParams(location.search)
const speaks = params.get('speaks') ?? 'probe'
const wrap = document.getElementById('wrap') as HTMLDivElement
const frame = document.getElementById('frame') as HTMLIFrameElement

type At = { top: number; height: number; client: number }
const said = window as unknown as { probeReady: boolean; at: At | null; probe: unknown }
said.probeReady = false
said.at = null
let lastTop = 0
addEventListener('message', (event) => {
  const data = event.data as (At & Record<string, unknown>) | null
  if (data?.[speaks] !== 'at') return
  said.at = data
  lastTop = data.top
  said.probeReady = true
})
const post = (message: Record<string, unknown>) => frame.contentWindow?.postMessage(message, '*')
const knock = setInterval(() => {
  if (said.probeReady) return clearInterval(knock)
  post({ [speaks]: 'where' })
}, 100)

const box = keeper()
const probe = {
  place(rect: Rect | null, show: boolean) {
    const style = boxStyle(box(rect))
    wrap.style.transform = style.transform
    wrap.style.width = `${style.width}px`
    wrap.style.height = `${style.height}px`
    Object.assign(wrap.style, seenStyle(show))
    /* As `Frames.tsx`: a shown page takes the pointer (and so is a frame the person can scroll). */
    wrap.style.pointerEvents = show ? 'auto' : 'none'
  },
  set(props: Record<string, string>) {
    Object.assign(wrap.style, props)
  },
  tell(message: { probe: string; top?: number }) {
    const { probe: what, ...rest } = message
    if (what === 'by' && speaks !== 'probe') post({ [speaks]: 'scroll', top: lastTop + (rest.top ?? 0) })
    else post({ [speaks]: what, ...rest })
  },
}
said.probe = probe

/* As `FrameBox` on its first render: the page loads in the box the rule gives a container not measured yet. */
probe.place(null, false)
frame.src = params.get('module') ?? ''
