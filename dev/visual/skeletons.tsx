import '@/index.css'

import { createRoot } from 'react-dom/client'

import { SkeletonList } from '@/components/ui/skeleton.tsx'

/*
 * What is being read and what is being drawn, before it is there, alone for the screenshot workflow
 * (`dev/visual/skeletons.shots.mjs`, `.github/workflows/visual.yml`): the modules menu's list being read,
 * a release's notes being read, and the bar along the canvas while a switch prepares. `?width=380` and
 * `&theme=light`.
 */

const width = Number(new URLSearchParams(location.search).get('width') ?? 380)

createRoot(document.getElementById('root')!).render(
  <div className="bg-background text-foreground flex min-h-screen w-full min-w-0 flex-col gap-3 p-3">
    <div data-shot="list" className="bg-card rounded-lg border" style={{ width }}>
      <p className="text-muted-foreground border-b px-3 py-2 text-xs">Kehikko modules</p>
      <SkeletonList className="p-2.5" label="Reading the modules…" rows={5} />
    </div>
    <div data-shot="notes" className="bg-card rounded-lg border p-4" style={{ width }}>
      <p className="text-foreground mb-3 text-sm font-medium">v1.4.0</p>
      <SkeletonList shape="lines" label="Reading the release notes…" rows={5} />
    </div>
    {/* The canvas while a switch prepares: the kehikko being left, dimmed by nothing, and the bar over its top. */}
    <main data-shot="switch" className="bg-background relative overflow-hidden rounded-lg border" style={{ width, height: 200 }}>
      <div className="absolute inset-x-3 top-3 bottom-3 grid grid-cols-2 gap-2">
        <div className="bg-card rounded-md border" />
        <div className="bg-card rounded-md border" />
      </div>
      <div role="status" className="switch-bar z-[2]" data-switch-bar="">
        <span className="sr-only">arranging…</span>
      </div>
    </main>
  </div>,
)
