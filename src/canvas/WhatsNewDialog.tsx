import { ExternalLink, GitBranch, LoaderCircle } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { Badge } from '@/components/ui/badge.tsx'
import { Button } from '@/components/ui/button.tsx'
import { Dialog } from '@/components/ui/dialog.tsx'
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal.tsx'
import { ScrollArea } from '@/components/ui/scroll-area.tsx'
import { Separator } from '@/components/ui/separator.tsx'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs.tsx'
import { APP_REPO, fetchNotes, openExternal, releasePage } from '@/host/releaseNotes.ts'
import { APP_ITEM, FOLLOWING_MAIN, releasesSaid, type NewsItem, type OpenAt } from '@/shared/whatsNew.ts'
import { KehikkoMark } from './Mark.tsx'
import { ModuleIcon } from './ModuleIcon.tsx'
import { ReleaseSections } from './ReleaseNotes.tsx'

export function WhatsNewDialog({
  open,
  items,
  onOpenChange,
  load = fetchNotes,
  focus = null,
}: {
  open: boolean
  items: readonly NewsItem[]
  /** Opened at a row (a container's Help → What's new…), or at a release with a handle marked in its notes: the row is selected, and the release scrolled to. */
  focus?: OpenAt | null
  onOpenChange(open: boolean): void
  load?: typeof fetchNotes
}) {
  const [selected, setSelected] = useState<string>(items[0]?.id ?? APP_ITEM)
  useEffect(() => {
    if (!items.some((one) => one.id === selected) && items[0]) setSelected(items[0].id)
  }, [items, selected])
  useEffect(() => {
    if (open && focus && items.some((one) => one.id === focus.item)) setSelected(focus.item)
  }, [open, focus, items])

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <ModalContent
        className="h-[min(620px,calc(100dvh-2rem))] sm:max-w-3xl"
        data-whats-new
        onOpenAutoFocus={(event) => {
          /* "Got it" is what most people press: Enter takes it, Tab walks back to the list. */
          const got = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>('[data-testid="whats-new-got-it"]')
          if (!got) return
          event.preventDefault()
          got.focus()
        }}
      >
        <ModalHeader
          icon={<KehikkoMark working={false} className="text-muted-foreground size-4" />}
          title="What’s new in Kehikot"
          context={<span data-testid="whats-new-range">Kehikot and your modules, as installed</span>}
        />
        <ModalBody scroll={false}>
        <Tabs
          value={selected}
          onValueChange={setSelected}
          orientation="vertical"
          className="flex min-h-0 flex-1 flex-col gap-0 sm:flex-row"
        >
            <NewsTabs items={items} />

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <ScrollArea className="min-h-0 flex-1" data-modal-scroll="">
              {items.map((item) => (
                <TabsContent key={item.id} value={item.id} className="flex min-w-0 flex-col px-5 py-4 sm:px-6" data-pane={item.id}>
                  <Pane item={item} load={load} focus={focus && focus.item === item.id ? focus : null} />
                </TabsContent>
              ))}
            </ScrollArea>
          </div>
        </Tabs>
        </ModalBody>
        <ModalFooter className="justify-end gap-3">
          <Button size="sm" onClick={() => onOpenChange(false)} data-testid="whats-new-got-it">
            Got it
          </Button>
        </ModalFooter>
      </ModalContent>
    </Dialog>
  )
}

/** One row's notes: its name and version, then its releases, newest first. */
function Pane({ item, load, focus }: { item: NewsItem; load: typeof fetchNotes; focus: OpenAt | null }) {
  const [date, setDate] = useState<string | null>(null)
  const onDate = useCallback((_tag: string, said: string | null) => setDate(said), [])
  if (item.preparing) return <Preparing item={item} />
  const repo = item.kind === 'app' ? APP_REPO : item.repo
  const onMain = item.follows === 'main' || item.follows === 'ahead'
  const single = item.tags.length === 1
  /* Several releases only when a mention opened it at another one than the installed (`withTag`). */
  const count = item.tags.length > 1 ? releasesSaid(item.tags.length) : null
  return (
    <>
      {/* `sm:pr-8`: the dialog's ✕ sits in this corner from 640 pixels up. */}
      <header className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2 sm:pr-8">
        <div className="min-w-0 space-y-1">
          <h3 className="flex items-center gap-2 text-base font-semibold">
            {item.kind === 'app' ? <KehikkoMark working={false} className="size-4 shrink-0" /> : <ModuleIcon id={item.id} name={item.name} className="size-4" />}
            {item.name}
          </h3>
          <p className="text-muted-foreground flex flex-wrap items-center gap-2 text-xs">
            <span className="font-mono" data-testid="whats-new-versions">
              {onMain ? `main · ${item.to}` : item.to}
            </span>
            {count ? (
              <Badge variant="outline" className="h-5 rounded-full px-2 text-[11px] font-normal">
                {count}
              </Badge>
            ) : null}
            {single && date ? <span data-testid="whats-new-date">{date}</span> : null}
          </p>
        </div>
        {repo ? (
          <Button
            variant="outline"
            size="sm"
            className="h-7 gap-1.5 text-xs"
            data-testid="whats-new-github"
            data-href={releasePage(repo)}
            onClick={() => openExternal(releasePage(repo))}
          >
            <ExternalLink className="size-3" aria-hidden />
            All releases on GitHub
          </Button>
        ) : null}
      </header>
      <Separator className="my-3" />
      <div className="min-w-0 text-sm">
        {onMain ? (
          <div className="bg-muted/50 flex items-start gap-3 rounded-lg px-4 py-3" data-testid="whats-new-main">
            <GitBranch className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="min-w-0 space-y-1">
              <p className="text-sm">{FOLLOWING_MAIN}</p>
              <p className="text-muted-foreground text-xs leading-relaxed">{item.name} has no release notes to show until its first release.</p>
            </div>
          </div>
        ) : !repo ? (
          <p className="text-muted-foreground text-xs" data-testid="whats-new-no-repo">
            {item.name}’s repository is not on GitHub, so there are no release notes to read here.
          </p>
        ) : (
          <ReleaseSections
            repo={repo}
            name={item.name}
            tags={item.tags}
            works={item.works}
            load={load}
            oneTrouble
            headings={!single}
            onDate={single ? onDate : undefined}
            focus={focus?.tag && focus.login ? { tag: focus.tag, login: focus.login } : null}
          />
        )}
      </div>
    </>
  )
}

/** A module whose update is still running: its notes come once it has finished. */
function Preparing({ item }: { item: NewsItem }) {
  return (
    <>
      <header className="flex min-w-0 items-start gap-2 sm:pr-8">
        <h3 className="flex items-center gap-2 text-base font-semibold">
          <ModuleIcon id={item.id} name={item.name} className="size-4" />
          {item.name}
        </h3>
      </header>
      <Separator className="my-3" />
      <div className="bg-muted/50 flex items-start gap-3 rounded-lg px-4 py-3" data-testid="whats-new-preparing">
        <LoaderCircle className="text-muted-foreground mt-0.5 size-4 shrink-0 motion-safe:animate-spin" aria-hidden />
        <div className="min-w-0 space-y-1">
          <p className="text-sm">Preparing…</p>
          <p className="text-muted-foreground text-xs leading-relaxed">
            {item.name} is still being updated. Its release notes appear here once the update has finished.
          </p>
        </div>
      </div>
    </>
  )
}

function NewsTabs({ items }: { items: readonly NewsItem[] }) {
  return (
    <aside className="bg-muted/40 flex min-w-0 shrink-0 flex-col border-b sm:min-h-0 sm:w-60 sm:border-r sm:border-b-0">
      <TabsList
        aria-label="Release notes"
        data-modal-scroll=""
        className="h-auto w-full justify-start gap-1 overflow-x-auto rounded-none bg-transparent px-2 py-2 sm:min-h-0 sm:flex-1 sm:flex-col sm:items-stretch sm:overflow-x-hidden sm:overflow-y-auto sm:overscroll-contain"
      >
        {items.map((item) => (
          <TabsTrigger
            key={item.id}
            value={item.id}
            data-item={item.id}
            className="text-muted-foreground hover:text-foreground data-[state=active]:text-foreground h-auto flex-none flex-col items-start gap-0.5 px-2.5 py-1.5 text-left text-[13px] font-normal data-[state=active]:font-medium"
          >
            <span className="flex w-full min-w-0 items-center gap-2">
              {item.kind === 'app' ? <KehikkoMark working={false} className="size-3.5 shrink-0" /> : <ModuleIcon id={item.id} name={item.name} />}
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
            </span>
            <span className="text-muted-foreground pl-5.5 font-mono text-[11px] font-normal" data-preparing={item.preparing ? '' : undefined}>
              {item.preparing ? (
                <span className="inline-flex items-center gap-1 font-sans">
                  <LoaderCircle className="size-3 shrink-0 motion-safe:animate-spin" aria-hidden />
                  Preparing…
                </span>
              ) : item.follows === 'main' || item.follows === 'ahead' ? (
                `main · ${item.to}`
              ) : (
                item.to
              )}
            </span>
          </TabsTrigger>
        ))}
      </TabsList>
    </aside>
  )
}
