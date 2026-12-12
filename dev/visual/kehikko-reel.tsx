import '@/index.css'

import { useState } from 'react'
import { createRoot } from 'react-dom/client'

import { KehikkoFooter } from '@/canvas/KehikkoReel.tsx'
import { TooltipProvider } from '@/components/ui/tooltip.tsx'

/*
 * The app's footer with its kehikko reel (`src/canvas/KehikkoReel.tsx`), drawn alone for the screenshot workflow
 * (`dev/visual/kehikko-reel.shots.mjs`, `.github/workflows/visual.yml`), under an empty page the size of the window as
 * the canvas would be: `?state=four` (four kehikot, the second open), `two`, `one`, and `long` (long names);
 * `&theme=light`, and `&border=none|solid|rounded|dotted|dashed` (Settings › Appearance's border, put on `<html>` as
 * `index.html` puts it). A container's outline stands in the canvas, so the footer's edge is compared with it. A press
 * switches as the app does. Nothing is fetched.
 */

const params = new URLSearchParams(location.search)
const state = params.get('state') ?? 'four'
document.documentElement.setAttribute('data-container-border', params.get('border') ?? 'rounded')
const canvas = (id: number, name: string, placed = 2) => ({ id, key: `k${id}`, name, project: 1, placements: Array.from({ length: placed }, (_, at) => ({ i: `m${at}` })) })
const LISTS: Record<string, ReturnType<typeof canvas>[]> = {
  four: [canvas(1, 'Alpha'), canvas(2, 'Beta'), canvas(3, 'Gamma'), canvas(4, 'Delta')],
  two: [canvas(1, 'Journey'), canvas(2, 'Review')],
  one: [canvas(1, 'Journey')],
  long: [canvas(1, 'Literature review and notes'), canvas(2, 'Drafting the methods chapter'), canvas(3, 'Supervisor feedback round')],
}
const list = LISTS[state] ?? LISTS.four!
window.fetch = (async () => new Response('{}', { headers: { 'content-type': 'application/json' } })) as typeof fetch

function Harness() {
  const [at, setAt] = useState(list[Math.min(1, list.length - 1)]!.id)
  return (
    <TooltipProvider>
      <div className="bg-background text-foreground flex h-screen w-full min-w-0 flex-col" data-shot-page>
        <main className="text-muted-foreground flex min-h-0 flex-1 items-center justify-center p-3 text-xs" data-shot-canvas>
          {/* A container's outline, drawn as `Container.tsx` draws it: what the footer's edge must match. */}
          <div className="container-frame relative flex size-full flex-col items-center justify-center overflow-hidden rounded-lg border" data-shot-frame>
            a container
          </div>
        </main>
        <KehikkoFooter canvases={list as never} open={(list.find((one) => one.id === at) ?? null) as never} onOpen={setAt} onCreate={() => {}} onDelete={() => {}} />
      </div>
    </TooltipProvider>
  )
}

createRoot(document.getElementById('root')!).render(<Harness />)
