import { Check, type LucideIcon } from 'lucide-react'
import { useEffect, useState, type ComponentType, type ReactNode } from 'react'

import { Dialog } from '@/components/ui/dialog.tsx'
import { ModalBody, ModalContent, ModalHeader } from '@/components/ui/modal.tsx'
import { ScrollArea } from '@/components/ui/scroll-area.tsx'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs.tsx'
import { cn } from '@/lib/utils'
import type { SettingsScope } from '@/shared/agentSettings.ts'

/**
 * The one settings window, drawn for each scope: the app's (`AgentSettingsHost`, from the gear in
 * the strip), a project's (the gear on its row in the projects menu), one kehikko's (the gear on its row in the
 * kehikko menu) and one module's (`ModuleSettingsDialog`, from its container's menu). The person's
 * words: settings live with what they are about. Each window holds only its own scope's settings
 * and its title says whose they are; there are no tabs between scopes.
 *
 * Two pieces, so a window's inside can be tested without a dialog:
 *  - `SettingsWindow`: the dialog — icon, title, the one sentence of what these settings affect.
 *  - `SettingsPages`: its inside — a nav of the window's pages when it has more than one (a tab
 *    list a keyboard walks with the arrows), and one page at a time beside it. A window of one page
 *    has no nav.
 */

/** An icon slot: a Lucide icon, or a component drawn the same way. */
export type IconLike = LucideIcon | ComponentType<{ className?: string }>

/** One page of a window, as its nav lists it. `note`: a count beside its title. */
export interface WindowPage {
  key: string
  title: string
  icon: IconLike
  note?: ReactNode
}

/** The dialog: the same look for every scope; the title says whose settings these are. */
export function SettingsWindow({
  open,
  onOpenChange,
  scope,
  icon,
  title,
  context,
  lead,
  wide,
  attrs,
  children,
}: {
  open: boolean
  onOpenChange(open: boolean): void
  scope: SettingsScope
  icon: ReactNode
  /** Whose settings these are (`settingsTitle`). */
  title: string
  /** A short fact beside the title. */
  context?: ReactNode
  /** One sentence of what these settings affect. */
  lead: ReactNode
  /** With a nav of pages beside the page: the wider window. */
  wide: boolean
  /** Data attributes a caller marks the window with. */
  attrs?: Record<`data-${string}`, string>
  children: ReactNode
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <ModalContent
        className={wide ? 'h-[min(720px,calc(100dvh-2rem))] sm:max-w-4xl' : 'max-h-[min(720px,calc(100dvh-2rem))] sm:max-w-2xl'}
        data-settings={scope}
        {...attrs}
        onOpenAutoFocus={(event) => {
          /* Focus starts on the page's own tab, so a link's page is where the keyboard is. */
          const tab = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('[data-settings-nav] [role="tab"][data-state="active"]')
          if (!tab) return
          event.preventDefault()
          tab.focus()
        }}
      >
        <ModalHeader icon={icon} title={title} context={context} description={lead} />
        <ModalBody scroll={false}>{children}</ModalBody>
      </ModalContent>
    </Dialog>
  )
}

/** A window's inside: its pages, with a nav when there is more than one. Exported for tests through its callers. */
export function SettingsPages({
  label,
  scope,
  pages,
  page,
  onPage,
  busy = false,
  saved,
  above,
  foot,
  empty,
  children,
}: {
  /** What the nav is called to assistive technology. */
  label: string
  scope: SettingsScope
  pages: readonly WindowPage[]
  /** The page shown; the first when it is not one of `pages`. */
  page: string
  onPage(page: string): void
  busy?: boolean
  /** How many changes were taken; each new one says "Saved" for a moment. Absent, nothing is said here. */
  saved?: number
  /** What stays put above the pages: it does not scroll with them. */
  above?: ReactNode
  /** Under the nav. */
  foot?: ReactNode
  /** Said when the window has no page. */
  empty?: ReactNode
  /** One page's content, by its key. Every page is drawn and the others hidden. */
  children(page: string): ReactNode
}) {
  const shown = pages.some((one) => one.key === page) ? page : (pages[0]?.key ?? '')
  const nav = pages.length > 1
  return (
    <Tabs
      value={shown}
      onValueChange={onPage}
      /* Tab reaches the nav without changing the page; the arrows move within it, and Enter, Space
         or a click opens the page. */
      activationMode="manual"
      orientation="vertical"
      className="flex min-h-0 flex-1 flex-col gap-0 sm:flex-row"
      data-settings-pages={scope}
    >
      {nav ? (
        <aside className="bg-muted/40 flex max-h-40 shrink-0 flex-col overflow-y-auto border-b sm:max-h-none sm:min-h-0 sm:w-52 sm:border-r sm:border-b-0" data-settings-nav={scope}>
          <TabsList aria-label={label} className="h-auto w-full flex-wrap justify-start gap-0.5 rounded-none bg-transparent p-2 sm:flex-col sm:flex-nowrap sm:items-stretch">
            {pages.map((one) => (
              <NavTab key={one.key} page={one} />
            ))}
          </TabsList>
          {foot}
        </aside>
      ) : null}

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" aria-busy={busy}>
        {saved === undefined ? null : <SavedNote saved={saved} />}
        {above ? <div className="flex shrink-0 flex-col gap-3 border-b px-5 py-3 sm:px-6">{above}</div> : null}
        <ScrollArea className="min-h-0 flex-1" data-modal-scroll="">
          <div className="flex min-w-0 flex-col gap-4 px-5 py-5 sm:px-6">
            {pages.length === 0 ? empty : null}
            {pages.map((one) => (
              <TabsContent key={one.key} value={one.key} forceMount className="flex min-w-0 flex-col gap-5 data-[state=inactive]:hidden">
                {children(one.key)}
              </TabsContent>
            ))}
          </div>
        </ScrollArea>
      </div>
    </Tabs>
  )
}

/** One page's tab in the nav: its icon, its title, and its note. */
function NavTab({ page }: { page: WindowPage }) {
  const { key, title, icon: Icon, note } = page
  return (
    <TabsTrigger
      value={key}
      data-section={key}
      className="text-muted-foreground hover:text-foreground data-[state=active]:text-foreground h-8 min-w-0 flex-none justify-start gap-2 px-2.5 text-[13px] font-normal data-[state=active]:font-medium"
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className="truncate">{title}</span>
      {note}
    </TabsTrigger>
  )
}

/** "Saved", for a moment after each change the host took. Said politely to a reader. */
function SavedNote({ saved }: { saved: number }) {
  const [showing, setShowing] = useState(false)
  useEffect(() => {
    if (saved === 0) return
    setShowing(true)
    const hide = setTimeout(() => setShowing(false), 1800)
    return () => clearTimeout(hide)
  }, [saved])
  return (
    <p
      role="status"
      aria-live="polite"
      data-saved={showing ? 'shown' : 'hidden'}
      className={cn(
        'text-muted-foreground pointer-events-none absolute top-4 right-6 z-10 flex items-center gap-1 text-xs transition-opacity duration-300',
        showing ? 'opacity-100' : 'opacity-0',
      )}
    >
      {showing ? (
        <>
          <Check className="size-3.5" aria-hidden />
          Saved
        </>
      ) : null}
    </p>
  )
}
