import { useEffect, useRef, useState } from 'react'

import { whyFramed } from '@/host/addressCheck.ts'
import { freshFrameCode } from '@/host/frameCode.ts'
import { decide } from '@/host/pageLog.ts'
import type { FramedModule } from '@/host/registry.ts'
import { addressOnly } from '@/shared/logLine.ts'
import { codedFrame } from '@/shared/moduleAddress.ts'

/*
 * A module frame's address with its frame code (protocol 2.151.0), for `ModuleFrame.tsx`. The code is
 * asked for as the frame is made (`freshFrameCode`), and again on each retry: a code is good once, for
 * a minute, so it is never taken from a reading of the modules. Until it comes the frame has no `src`
 * (and its `onLoad` greets nothing), so the module's page is loaded once, with its code.
 */

/** The frame's address with a fresh code; null until the code comes (the frame has no `src` until then). */
export function useCodedAddress(address: string, id: string): string | null {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void freshFrameCode(id).then((code) => {
      if (live) setSrc(codedFrame(address, code))
    })
    return () => {
      live = false
    }
  }, [address, id])
  return src
}

/** The page log's line for this frame's address and why (`addressCheck.ts`): origin and path, never the query. */
export function useFramedLine(src: string | null, framed: FramedModule): void {
  const framedHow = useRef(framed)
  framedHow.current = framed
  useEffect(() => {
    if (src) decide('frames', `${framedHow.current.id}: framed at ${addressOnly(src)} — ${whyFramed(framedHow.current)}`)
  }, [src])
}

/** The frame's page loaded again from its address, with a fresh code, while `still()` holds. */
export function reloadCoded(frame: HTMLIFrameElement, id: string, still: () => boolean): void {
  void freshFrameCode(id).then((code) => {
    const src = frame.getAttribute('src')
    if (src && still()) frame.setAttribute('src', codedFrame(src, code))
  })
}
