import { lazy, Suspense, useState, type ComponentType, type ReactNode } from 'react'
import { Button } from '@/components/ui/button.tsx'
import { Dialog } from '@/components/ui/dialog.tsx'
import { ModalBody, ModalContent, ModalHeader } from '@/components/ui/modal.tsx'

/** What a page loaded on demand says when its file could not be loaded. */
export interface LazyPageSaid {
  failed: string
  reload: string
}

/** What every window loaded on demand takes: whether it is open, and the word back. */
export interface WindowProps {
  open: boolean
  onOpenChange(open: boolean): void
}

/** What is said, in a window of its own, when a window's file could not be loaded. `title`: the window that was asked for. */
export interface LazyWindowSaid extends LazyPageSaid {
  title: string
}

/** The same words for every window: what could not be loaded, why that usually is, and the press. */
export const windowSaid = (title: string): LazyWindowSaid => ({
  title,
  failed: 'This could not be loaded: Kehikot may have been updated since this window opened.',
  reload: 'Reload',
})

/** The window that says a window could not be loaded (`lazyWindow` has why), with the Reload press. */
export function WindowMissing({ open, onOpenChange, said, reload = () => window.location.reload() }: WindowProps & { said: LazyWindowSaid; reload?: () => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <ModalContent className="sm:max-w-md" data-window-missing="">
        <ModalHeader title={said.title} description={said.failed} />
        <ModalBody>
          <Button type="button" size="sm" variant="outline" onClick={reload}>
            {said.reload}
          </Button>
        </ModalBody>
      </ModalContent>
    </Dialog>
  )
}

/**
 * A window loaded when it is first opened. Nothing is drawn, and nothing fetched, until then; from then on it stays,
 * so it closes and opens again as any window does. One whose file is gone is a window that says so: the file is named
 * by the build, so after the app updates, a window opened before it asks for a name that is gone and the import rejects.
 * React keeps what `lazy` settled on, so only a reload (a new page names the new file) tries again.
 */
export function lazyWindow<P extends WindowProps>(load: () => Promise<ComponentType<P>>, said: LazyWindowSaid, reload?: () => void): (props: P) => ReactNode {
  const Window = lazy<ComponentType<WindowProps>>(() =>
    load().then(
      (window) => ({ default: window as unknown as ComponentType<WindowProps> }),
      () => ({ default: ({ open, onOpenChange }: WindowProps) => <WindowMissing open={open} onOpenChange={onOpenChange} said={said} reload={reload} /> }),
    ),
  )
  return function LazyWindow(props: P) {
    const [asked, setAsked] = useState(props.open)
    if (props.open && !asked) setAsked(true)
    return asked || props.open ? (
      <Suspense fallback={null}>
        <Window {...props} />
      </Suspense>
    ) : null
  }
}
