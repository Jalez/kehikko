import { lazy, Suspense, type ComponentType } from 'react'
import { Button } from '@/components/ui/button.tsx'

/** What a page loaded on demand says when its file could not be loaded. */
export interface LazyPageSaid {
  failed: string
  reload: string
}

/**
 * A page loaded when it is first opened, so the first load does not carry it. Its file is named by the build: after
 * the app updates, a window opened before it asks for a name that is gone, and the import rejects. That is said on
 * the page with a Reload press (a new page names the new file), never a blank. React keeps what `lazy` settled on, so
 * only a reload tries again.
 */
export function lazyPage(load: () => Promise<ComponentType>, said: LazyPageSaid, reload: () => void = () => window.location.reload()): ComponentType {
  const Page = lazy<ComponentType>(() =>
    load().then(
      (page) => ({ default: page }),
      () => ({
        default: () => (
          <div role="alert" className="flex flex-col items-start gap-2 text-sm">
            <p>{said.failed}</p>
            <Button type="button" size="sm" variant="outline" onClick={reload}>
              {said.reload}
            </Button>
          </div>
        ),
      }),
    ),
  )
  return () => (
    <Suspense fallback={null}>
      <Page />
    </Suspense>
  )
}
