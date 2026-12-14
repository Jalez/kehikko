import { ExternalLink, GitBranch, LoaderCircle } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, memo } from 'react'

import { Badge } from '@/components/ui/badge.tsx'
import { Button } from '@/components/ui/button.tsx'
import { Dialog } from '@/components/ui/dialog.tsx'
import { ModalBody, ModalContent, ModalFooter, ModalHeader } from '@/components/ui/modal.tsx'
import { ScrollArea } from '@/components/ui/scroll-area.tsx'
import { Separator } from '@/components/ui/separator.tsx'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs.tsx'
import { APP_REPO, fetchNotes, openExternal, releasePage } from '@/host/releaseNotes.ts'
import { APP_ITEM, withModule, FOLLOWING_MAIN, mergeItems, newsItems, releasesSaid, type NewsItem, type OpenAt, type WhatsNewAnswer } from '@/shared/whatsNew.ts'
import { fetchWhatsNew, onOpenWhatsNew, onPoke } from '@/host/whatsNewClient.ts'
import { releasesToCheck, withTag, type Release } from '@/shared/whatsNewMentions.ts'
import { postMentions } from '@/host/whatsNewMentionsClient.ts'
import { watchApp } from '@/host/appUpdate.ts'
import { useShownVersion } from './useShownVersion.ts'
import { KehikkoMark } from './Mark.tsx'
import { ModuleIcon } from './ModuleIcon.tsx'
import { ReleaseSections } from './ReleaseNotes.tsx'
import { onUpdatesChanged } from '@/host/updates.ts'
import { stepsNow, subscribeSteps } from '@/host/jobSteps.ts'

/**
 * "What's new in Kehikot": the release notes of what is installed — Kehikot first, then every module by name — in
 * one dialog. It opens when the person asks: Help, Settings › About, a module's notes, an Inbox mention
 * (`openWhatsNew`), at a row or a release when one is named.
 *
 * ## No news is kept
 *
 * It used to tell of updates by itself — a notice in the header, a record of what the person had acknowledged, an
 * announcement, a switch in Settings › About. The person asked for the header's "What's new" out, and all of that
 * went with it: update news is the modules menu's own (a module that moved says "Updated"; one that can, has a
 * border). Nothing is recorded about what was read.
 *
 * ## What `WhatsNewHost` still does
 *
 * Mounted once beside the other windows. It reads what is installed at start and whenever an update lands, so the
 * person's handle can be looked for in those releases' notes (`releasesToCheck` → `postMentions`): the host tells
 * the Inbox once per release and handle, whatever is asked again. While the dialog is open, a module still updating
 * on the server is a "Preparing…" row that fills in once its update is done (the Updates menu's `pokeWhatsNew`, and
 * the host's news of an update's steps), that module's copy alone read again.
 *
 * ## The dialog
 *
 * shadcn parts throughout: a Dialog, Tabs (a list on the left, a strip on top under 640 pixels), a ScrollArea of
 * notes drawn by `ReleaseSections` — the Markdown-only drawing every release note uses — and "Got it".
 */

export function WhatsNewDialog({
  open,
  items,
  onClose,
  load = fetchNotes,
  focus = null,
}: {
  open: boolean
  items: readonly NewsItem[]
  /** Opened at a row (a container's Help → What's new…), or at a release with a handle marked in its notes: the row is selected, and the release scrolled to. */
  focus?: OpenAt | null
  onClose(): void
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
    <Dialog open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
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
          <Button size="sm" onClick={() => onClose()} data-testid="whats-new-got-it">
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

/** What the host needs from outside, all replaceable in a test. */
export interface WhatsNewDeps {
  load?: typeof fetchWhatsNew
  notes?: typeof fetchNotes
  /** The running app's version: undefined while not known yet, null outside the app. */
  app?: string | null
  /** The open project, whose Inbox is told of a mention of the person in the notes. */
  project?: number | null
  /** Ask the host to look for the person's handle in these releases' notes. */
  mentions?: typeof postMentions
}

/** Mounted once by the page. */
function WhatsNewHostNow(props: WhatsNewDeps = {}) {
  const { shown } = useShownVersion()
  /* Inside the app its version; elsewhere there is no Kehikot release to show. */
  const app = 'app' in props ? props.app : shown === null ? undefined : shown.kind === 'app' ? shown.version : null
  return app === undefined ? null : <Host {...props} app={app} />
}

/**
 * A "Preparing…" row fills in when the host says its update ended: the news of an update's
 * steps (`{ steps: true }`, read into `jobSteps.ts`), and then that module alone is read again
 * (`again`). Nothing is asked while nothing is said, and nothing is watched while no row prepares.
 */
function useEndedUpdates(rows: readonly NewsItem[], again: { current: (module: string) => Promise<void> }): void {
  const preparing = rows.filter((one) => one.preparing).map((one) => one.id).join(',')
  /** Which ended job each module was read again for: a job's end is kept a few seconds and read again each second. */
  const actedOn = useRef(new Map<string, string>())
  useEffect(() => {
    if (!preparing) return
    const waiting = preparing.split(',')
    const look = () => {
      for (const id of waiting) {
        const end = endOf(stepsNow()[id])
        if (end === null || actedOn.current.get(id) === end) continue
        actedOn.current.set(id, end)
        void again.current(id)
      }
    }
    const stop = subscribeSteps(look)
    look()
    return stop
  }, [preparing, again])
}

/** The module a poke from the Updates menu is about. */
function pokedModule(poke: { updated: string } | { failed: string }): string {
  return 'failed' in poke ? poke.failed : poke.updated
}

/** A read of one module laid into the whole answer already held; a whole read as it is. */
function heldWith(held: WhatsNewAnswer | null, got: WhatsNewAnswer, module: string | undefined): WhatsNewAnswer {
  return module && held ? withModule(held, got, module) : got
}

/** An ended job, said so the same end is the same words: its time no longer moves once it ended. Null while it runs. */
function endOf(job: { step: string; totalMs: number } | undefined): string | null {
  return job && (job.step === 'done' || job.step === 'failed') ? `${job.step}:${job.totalMs}` : null
}

function Host({ app, load = fetchWhatsNew, notes = fetchNotes, project = null, mentions = postMentions }: WhatsNewDeps & { app: string | null }) {
  /** The dialog's rows. */
  const [items, setItems] = useState<NewsItem[]>([])
  const [open, setOpen] = useState(false)
  /** Where the dialog was opened at: an Inbox mention's release. */
  const [focus, setFocus] = useState<OpenAt | null>(null)
  /** What is installed, its releases looked at for the person's handle. */
  const [installed, setInstalled] = useState<NewsItem[]>([])
  /** The app version the desktop app is bringing, once it is downloading or ready. */
  const [next, setNext] = useState<string | null>(null)
  const openRef = useRef(false)
  openRef.current = open
  /** The last whole answer: a module read again replaces its own row in it (`withModule`). */
  const held = useRef<WhatsNewAnswer | null>(null)
  const alive = useRef(true)

  const read = useCallback(
    async (fresh = true, module?: string): Promise<WhatsNewAnswer | null> => {
      const got = await load(undefined, fresh, module)
      return got ? heldWith(held.current, got, module) : null
    },
    [load],
  )

  /** Read again: what is installed, and the open dialog's rows. */
  const tell = useRef<(given?: WhatsNewAnswer) => Promise<void>>(async () => {})
  tell.current = async (given?: WhatsNewAnswer) => {
    const answer = given ?? (await read())
    if (!alive.current || !answer) return
    held.current = answer
    const rows = newsItems({ answer, app })
    setInstalled(rows)
    if (openRef.current) setItems((was) => mergeItems(was, rows))
  }

  /* The app the desktop app is bringing: its notes are the person's too. */
  useEffect(() => {
    const watching = watchApp((status) =>
      setNext(status.version && (status.state === 'downloading' || status.state === 'ready' || status.state === 'installing') ? status.version : null),
    )
    return () => watching.stop()
  }, [])

  /* The releases the person has, looked at for their handle: the host tells the Inbox once per release and handle. */
  const asked = useRef('')
  useEffect(() => {
    if (project === null) return
    const releases: Release[] = releasesToCheck(installed, next)
    const key = `${project}|${JSON.stringify(releases)}`
    if (!releases.length || asked.current === key) return
    asked.current = key
    void mentions(project, releases)
  }, [installed, next, project, mentions])

  /* At start: what is installed, once. */
  useEffect(() => {
    alive.current = true
    void (async () => {
      /* Shared with a read already out: StrictMode mounts this twice in development. */
      const first = await read(false)
      if (alive.current && first) await tell.current(first)
    })()
    return () => {
      alive.current = false
    }
  }, [read])

  /** One module the host said moved: its copy alone read again, its row alone replaced. */
  const again = useRef<(module: string) => Promise<void>>(async () => {})
  again.current = async (module: string) => {
    const answer = await read(true, module)
    if (answer) await tell.current(answer)
  }

  useEffect(() => onPoke((poke) => void again.current(pokedModule(poke))), [])

  useEndedUpdates(items, again)

  /* The host updated a module by itself, or began to (`server/modules/autoUpdates.ts`): what is installed, again. */
  useEffect(() => onUpdatesChanged(() => void tell.current()), [])

  /* Asked for: Help, Settings → About, a module's notes, an Inbox mention. Everything installed. */
  useEffect(
    () =>
      onOpenWhatsNew((at) => {
        void (async () => {
          const answer = await read()
          if (!answer || !alive.current) return
          held.current = answer
          const listed = newsItems({ answer, app })
          /* Opened at a release (an Inbox mention): that release is among its row's. */
          const all = at?.tag ? listed.map((one) => (one.id === at.item ? { ...one, tags: withTag(one.tags, at.tag!) } : one)) : listed
          setFocus(at && all.some((one) => one.id === at.item) ? at : null)
          setInstalled(listed)
          setItems(openRef.current ? (was) => mergeItems(was, all) : all)
          setOpen(true)
        })()
      }),
    [app, read],
  )

  const close = () => {
    setOpen(false)
    setFocus(null)
  }

  return <WhatsNewDialog open={open} items={items} onClose={close} load={notes} focus={focus} />
}

/* Drawn again only when its own props change, not on every render of the page around it (`dev/perf/renders.mjs`). */
export const WhatsNewHost = memo(WhatsNewHostNow)
