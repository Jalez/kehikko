import { ChevronRight, CornerLeftUp, FolderGit2, Layers } from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button.tsx'
import { Dialog } from '@/components/ui/dialog.tsx'
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal.tsx'
import type { Entry, Listing } from '@/shared/projects.ts'
import { fetchFolders } from '@/host/projectsClient.ts'
import { Hint } from './Hint.tsx'

type BrowserProps = {
  open: boolean
  onOpenChange(open: boolean): void
  /** Where to start walking. The open project's folder, or the server's default. */
  start: string | null
  onPick(path: string): void
  /** The dialog's words, for a use other than adding ("Locate…"). Adding's own by default. */
  title?: string
  description?: ReactNode
  /** The button that picks the folder the dialog is standing in. */
  pick?: string
  /** The button on each row that picks that folder. */
  pickOne?: string
  /** Said above the buttons: a refusal, and what to do about it. */
  children?: ReactNode
}

function useFolderBrowser({ open, start }: Pick<BrowserProps, 'open' | 'start'>) {
  const [listing, setListing] = useState<Listing | null>(null)
  const [trouble, setTrouble] = useState<string | null>(null)
  const [at, setAt] = useState<string | null>(null)

  /* The dialog opens where the person already is. Starting at home every time
     would make "add the folder next to this one" a walk down from the top, and
     the commonest second project is a sibling of the first. */
  useEffect(() => {
    if (open) setAt(start)
  }, [open, start])

  const walk = useCallback((path: string | null) => {
    setAt(path)
  }, [])

  useEffect(() => {
    if (!open) return
    const stop = new AbortController()
    void (async () => {
      try {
        setListing(await fetchFolders(at, stop.signal))
        setTrouble(null)
      } catch (error) {
        if (stop.signal.aborted) return
        /* Where it was asked to start cannot be listed — the folder a missing
           project used to sit in may be gone too. Home, rather than a dialog
           with nowhere to walk from. */
        if (at !== null && at === start) {
          setAt(null)
          return
        }
        /* The server's own sentence. "That folder is outside the places this
           host will list" is something a person can act on; 403 is not. */
        setTrouble((error as Error).message)
      }
    })()
    return () => stop.abort()
  }, [open, at])

  return { listing, trouble, at, walk }
}

/**
 * The folder browser, which is server-backed, and that is not a shortcut.
 *
 * A browser cannot hand a page a real filesystem path. `showDirectoryPicker()`
 * returns an opaque handle: the page may read files THROUGH it and can never
 * learn where it points. What this host needs is the string
 * `/Users/somebody/Projects/thesis`, because that string becomes
 * `kehikot.context.projectPath` and every module joins its own subdirectory
 * onto it. A handle cannot be turned into that, by any means, on purpose.
 *
 * So the server lists directory NAMES and this draws them. Every refusal lives
 * on that side — see the four rules at the top of `server/projects/folders.ts` — and
 * this component decides nothing about where it may look. It walks down from
 * home, it walks up as far as the roots allow, and when the server says no it
 * shows the sentence the server gave.
 *
 * ## What a folder is, shown rather than assumed
 *
 * Repository, worktree, has-epics. The last is the one that changes what a
 * kehikko there can do, and showing it before the project is added is what
 * stops somebody adding one and then wondering why the epic picker is empty.
 */
export function Browser(props: BrowserProps) {
  const { open, onOpenChange, onPick, description, children, title = 'Add a project', pick = 'add this folder', pickOne = 'add' } = props
  const browser = useFolderBrowser(props)
  const { listing, trouble, at } = browser

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <ModalContent className="sm:max-w-2xl">
        <ModalHeader
          title={title}
          titleClassName="text-base"
          description={description ?? (
              <>
                A project is a folder — a repository, a git worktree, or any folder with work in it. It does
                not need spaces to be a project; you can make them once it is open.
              </>
            )}
          descriptionClassName="text-sm leading-relaxed"
        />
        {/* The folder list is what scrolls; the path above it and the buttons below stay put. */}
        <ModalBody scroll={false} className="gap-4 px-4 py-4 sm:px-5">

        {/* The path this dialog is standing in. `break-all` and its own row,
            because a path is the long unbreakable string that sets a
            min-content floor under everything sharing a line with it. */}
        <p className="text-muted-foreground font-mono text-[11px] break-all">
          {listing?.path ?? at ?? 'your home folder'}
        </p>

        {trouble ? <p className="text-destructive text-xs">{trouble}</p> : null}

        <FolderList {...browser} onPick={onPick} pickOne={pickOne} />

        {children}

        </ModalBody>
        <ModalFooter>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            cancel
          </Button>
          {/* Adding the folder you are STANDING in, not one you highlighted.
              A walk has an obvious current place and a selection would be a
              second piece of state saying the same thing — and disagreeing with
              it the moment somebody walks without re-picking. */}
          <Button size="sm" disabled={!listing} onClick={() => listing && onPick(listing.path)} data-tour="add-folder">
            {pick}
          </Button>
        </ModalFooter>
      </ModalContent>
    </Dialog>
  )
}

function Row({
  entry,
  onEnter,
  onPick,
  pick,
}: {
  entry: Entry
  onEnter(): void
  onPick(path: string): void
  pick: string
}) {
  return (
    <li className="flex items-center gap-1">
      <button
        type="button"
        className="hover:bg-accent flex min-w-0 flex-1 items-center gap-2 px-3 py-1.5 text-left text-xs"
        onClick={onEnter}
      >
        <ChevronRight className="text-muted-foreground size-3 shrink-0" />
        <span className="min-w-0 truncate">{entry.name}</span>
        {/* Plain words rather than badges. A shadcn `Badge` is
            `whitespace-nowrap` in its base, and a nowrap child sets a
            min-content floor under everything above it — which has already
            given a two-hundred pixel container an eleven-hundred pixel floor once in
            this codebase. Nothing here needs to be a badge. */}
        {entry.git ? (
          <span className="text-muted-foreground inline-flex shrink-0 items-center gap-0.5 text-[10px]">
            <FolderGit2 className="size-3" /> repo
          </span>
        ) : null}
        {entry.worktree ? (
          <span className="text-muted-foreground inline-flex shrink-0 items-center gap-0.5 text-[10px]">
            <FolderGit2 className="size-3" /> worktree
          </span>
        ) : null}
        {entry.epics ? (
          <span className="text-muted-foreground inline-flex shrink-0 items-center gap-0.5 text-[10px]">
            <Layers className="size-3" /> spaces
          </span>
        ) : null}
      </button>
      <Hint label={pick === 'add' ? `add ${entry.name} as a project` : `${pick}: ${entry.name}`} side="left">
        <Button
          variant="ghost"
          size="sm"
          className="mr-1 h-6 shrink-0 px-2 text-[11px]"
          onClick={() => onPick(entry.path)}
        >
          {pick}
        </Button>
      </Hint>
    </li>
  )
}

function FolderList({ listing, trouble, walk, onPick, pickOne }: ReturnType<typeof useFolderBrowser> & {
  onPick(path: string): void
  pickOne: string
}) {
  return (
    <div className="min-h-24 flex-1 overflow-y-auto overscroll-contain rounded-md border" data-modal-scroll="">
      <ul className="divide-y">
        {listing?.parent ? (
          <li>
            <button
              type="button"
              className="hover:bg-accent flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs"
              onClick={() => walk(listing.parent)}
            >
              <CornerLeftUp className="text-muted-foreground size-3 shrink-0" />
              <span className="text-muted-foreground">up one</span>
            </button>
          </li>
        ) : null}
        {(listing?.entries ?? []).map((entry) => (
          <Row key={entry.path} entry={entry} onEnter={() => walk(entry.path)} onPick={onPick} pick={pickOne} />
        ))}
        {listing && !listing.entries.length && !trouble ? (
          <li className="text-muted-foreground px-3 py-3 text-xs">
            No folders in here. This one can still be added.
          </li>
        ) : null}
      </ul>
      {/* Said out loud rather than silently clipped: a list that quietly
          ends is a list somebody believes is the whole of it. */}
      {listing?.more ? (
        <p className="text-muted-foreground border-t px-3 py-2 text-[11px]">
          {listing.more} more folder{listing.more === 1 ? '' : 's'} in here are not listed.
        </p>
      ) : null}
    </div>
  )
}
