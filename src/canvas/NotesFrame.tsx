import { ExternalLink } from 'lucide-react'
import { type ReactNode } from 'react'
import { Button } from '@/components/ui/button.tsx'
import { quietFocus } from '@/host/focusKeep.ts'
import { Dialog } from '@/components/ui/dialog.tsx'
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal.tsx'
import { openExternal } from '@/host/releaseNotes.ts'

/** The frame of every notes dialog: its title and context, the notes, and "Open on GitHub" when there is a page. */
export function NotesFrame({
  open,
  onOpenChange,
  opener,
  title,
  context,
  page,
  children,
}: {
  open: boolean
  onOpenChange(open: boolean): void
  opener: HTMLElement | null
  title: string
  context: string
  page: string | null
  children: ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <ModalContent
        className="max-h-[min(40rem,calc(100dvh-2rem))] sm:max-w-xl"
        data-testid="release-notes"
        onCloseAutoFocus={(event) => {
          /* Radix returns focus to a DialogTrigger, and these dialogs have none: it goes back to the button that
             opened it, quietly. */
          event.preventDefault()
          quietFocus(opener)
        }}
      >
        <ModalHeader title={title} titleClassName="text-base" context={context} />
        {/* It scrolls, and holds nothing to focus while the notes are read, when they cannot be, and when no change has a
            detail: it takes the keyboard itself, as WebKit gives a scrolling box none (axe's
            `scrollable-region-focusable`). */}
        <ModalBody
          tabIndex={0}
          role="region"
          aria-label="Release notes"
          className="focus-visible:ring-ring gap-0 py-2 text-sm focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset sm:px-5"
          data-testid="release-notes-body"
        >
          {children}
        </ModalBody>
        {page ? (
          <ModalFooter>
            <Button variant="outline" size="sm" className="h-7 gap-1.5 text-xs" data-testid="release-notes-github" data-href={page} onClick={() => openExternal(page)}>
              <ExternalLink className="size-3" />
              Open on GitHub
            </Button>
          </ModalFooter>
        ) : null}
      </ModalContent>
    </Dialog>
  )
}
