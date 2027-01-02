import { ScrollText } from 'lucide-react'
import { useCallback, useState, type ReactNode } from 'react'

import { notesLabel } from '@/host/releaseNotes.ts'
import { IconButton } from './IconButton.tsx'
import { lazyWindow, windowSaid } from './lazyPage.tsx'

const notes = () => import('./Windows.ts')

const ReleaseNotesWindow = lazyWindow(() => notes().then((module) => module.ReleaseNotesDialog), windowSaid('Release notes'))
const ModuleNotesWindow = lazyWindow(() => notes().then((module) => module.ModuleNotesDialog), windowSaid('Release notes'))
export const MovedNotesWindow = lazyWindow(() => notes().then((module) => module.MovedNotesDialog), windowSaid('Release notes'))

/**
 * Release notes: a small icon beside a version, and the dialog it opens.
 *
 * ## The button
 *
 * Every version in a version list — a module's picker, Kehikot's releases, the
 * app row in Updates — can carry one: a scroll icon whose tooltip and
 * accessible name are "Show release notes for v1.2.0". It shows notes and does
 * nothing else: the press stops where it is, so the row it sits in is not
 * chosen, pinned or installed. Sixteen pixels drawn, twenty-four to hit (an
 * `after:` box around it, as the Remove in the pick lists has), so the row
 * keeps its height.
 *
 * ## The dialog
 *
 * Modal and the host's own (`components/ui/dialog.tsx`), because notes are
 * longer than a menu: "What's new in Notes v1.2.0", the notes in a scrolling
 * body, and "Open on GitHub" — which opens the release page in the person's
 * browser (`openExternal`). Reading and failing are said inside it. Escape or
 * the ✕ closes it and puts focus back on the button that opened it, without
 * raising that button's tooltip: nobody asked what it is, they just used it.
 *
 * ## Untrusted text
 *
 * The notes are drawn from the tree `shared/markdown.ts` makes, with React
 * elements whose children are strings. Nothing is ever set as HTML.
 */

/** A version's notes button. `onShow` gets the button, so focus can come back to it. */
export function NotesButton({ version, onShow }: { version: string; onShow(opener: HTMLElement): void }) {
  const label = notesLabel(version)
  return (
    /* Focus handed back as the dialog closes does not raise the label (`data-quiet-focus`, which `Hint` reads). */
    <IconButton
      look="bare"
      label={label}
      data-testid="release-notes-button"
      data-notes={version}
      onPointerDown={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
      }}
      onClick={(event) => {
        event.preventDefault()
        event.stopPropagation()
        onShow(event.currentTarget)
      }}
      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring relative inline-flex size-4 shrink-0 cursor-default items-center justify-center rounded-sm outline-none after:absolute after:-inset-1 after:content-[''] focus-visible:ring-2"
    >
      <ScrollText className="size-3" />
    </IconButton>
  )
}

interface Asked {
  repo: string
  tag: string
  name: string
  /** What the title calls it: `0.1.24`, or the tag. */
  version: string
  opener: HTMLElement | null
}

/**
 * The dialog, and a `show` to open it. The component that owns the version
 * list renders `dialog` and passes `show` to its buttons; `open` is true while
 * it stands, so a popover around the list can keep itself open meanwhile and
 * the focus has somewhere to come back to.
 */
export function useReleaseNotes(): {
  show(asked: Asked): void
  open: boolean
  dialog: ReactNode
} {
  const [asked, setAsked] = useState<Asked | null>(null)
  const [open, setOpen] = useState(false)
  const show = useCallback((next: Asked) => {
    setAsked(next)
    setOpen(true)
  }, [])
  const dialog = asked ? (
    <ReleaseNotesWindow
      key={`${asked.repo}@${asked.tag}`}
      repo={asked.repo}
      tag={asked.tag}
      name={asked.name}
      version={asked.version}
      open={open}
      onOpenChange={setOpen}
      opener={asked.opener}
    />
  ) : null
  return { show, open, dialog }
}

/** What a module's "What's new" asks for: its repository, its name, and the releases, newest first. */
interface AskedMany {
  repo: string
  name: string
  tags: string[]
  /** Which Kehikot each release works with, by tag: "Works with Kehikot 0.1.39 and later". */
  works?: Record<string, string>
  opener: HTMLElement | null
}

/**
 * The notes of several releases of one module, in one dialog — what the
 * Updates menu's "What's new" opens for a module that has more than one
 * release since the one it runs. The same dialog as one release's, with each
 * release's notes under its own heading, newest first. `show` and `open` as
 * `useReleaseNotes` has them.
 */
export function useModuleNotes(): { show(asked: AskedMany): void; open: boolean; dialog: ReactNode } {
  const [asked, setAsked] = useState<AskedMany | null>(null)
  const [open, setOpen] = useState(false)
  const show = useCallback((next: AskedMany) => {
    setAsked(next)
    setOpen(true)
  }, [])
  const dialog = asked ? (
    <ModuleNotesWindow
      key={`${asked.repo}@${asked.tags.join(',')}`}
      repo={asked.repo}
      name={asked.name}
      tags={asked.tags}
      works={asked.works}
      open={open}
      onOpenChange={setOpen}
      opener={asked.opener}
    />
  ) : null
  return { show, open, dialog }
}
