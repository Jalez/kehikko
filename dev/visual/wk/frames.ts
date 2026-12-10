/**
 * The host page's one page, driven by dev/visual/wk/probe.swift: placed and sized by the host's own rule
 * (`keeper`, `boxStyle` from `src/host/frameBox.ts`) and hidden with `visibility`, as `FrameBox` does it. Built with
 * `bun build dev/visual/wk/frames.ts --outdir dev/visual/wk/out` (CI only).
 *
 *   probe.place(rect | null, seen)   the container's body as `rects.ts` measured it (null: not on screen), and seen
 *   probe.tell(message)              a message to the module (see module.html)
 */
import { boxStyle, keeper } from '../../../src/host/frameBox.ts'
import type { Rect } from '../../../src/host/framing.ts'

const params = new URLSearchParams(location.search)
const wrap = document.getElementById('wrap') as HTMLDivElement
const frame = document.getElementById('frame') as HTMLIFrameElement

const said = window as unknown as { probeReady: boolean; at: unknown; probe: unknown }
said.probeReady = false
said.at = null
addEventListener('message', (event) => {
  if ((event.data as { probe?: string } | null)?.probe !== 'at') return
  said.at = event.data
  said.probeReady = true
})
const knock = setInterval(() => {
  if (said.probeReady) return clearInterval(knock)
  frame.contentWindow?.postMessage({ probe: 'where' }, '*')
}, 100)

const box = keeper()
said.probe = {
  place(rect: Rect | null, show: boolean) {
    const style = boxStyle(box(rect))
    wrap.style.transform = style.transform
    wrap.style.width = `${style.width}px`
    wrap.style.height = `${style.height}px`
    wrap.style.visibility = show ? 'visible' : 'hidden'
    /* As `Frames.tsx`: a shown page takes the pointer (and so is a frame the person can scroll). */
    wrap.style.pointerEvents = show ? 'auto' : 'none'
  },
  /* Past the rule, to take the fault apart: a box set by hand. */
  raw(x: number, y: number, width: number, height: number, show: boolean) {
    wrap.style.transform = `translate(${x}px, ${y}px)`
    wrap.style.width = `${width}px`
    wrap.style.height = `${height}px`
    wrap.style.visibility = show ? 'visible' : 'hidden'
    wrap.style.pointerEvents = show ? 'auto' : 'none'
  },
  /* One property of the wrapper at a time, to tell which change does it. */
  set(props: Record<string, string>) {
    Object.assign(wrap.style, props)
  },
  tell(message: unknown) {
    frame.contentWindow?.postMessage(message, '*')
  },
}

/* As `FrameBox` on its first render: the page loads in the box the rule gives a container not measured yet. */
;(said.probe as { place: (rect: Rect | null, show: boolean) => void }).place(null, false)
frame.src = params.get('module') ?? ''
