import { useCallback, useEffect, useRef, useState, memo } from 'react'
import { fetchNotes } from '@/host/releaseNotes.ts'
import { withModule, mergeItems, newsItems, type NewsItem, type OpenAt, type WhatsNewAnswer } from '@/shared/whatsNew.ts'
import { fetchWhatsNew, onOpenWhatsNew, onPoke } from '@/host/whatsNewClient.ts'
import { releasesToCheck, withTag, type Release } from '@/shared/whatsNewMentions.ts'
import { postMentions } from '@/host/whatsNewMentionsClient.ts'
import { watchApp } from '@/host/appUpdate.ts'
import { useShownVersion } from './useShownVersion.ts'
import { onUpdatesChanged } from '@/host/updates.ts'
import { stepsNow, subscribeSteps } from '@/host/jobSteps.ts'
import { lazyWindow, windowSaid } from './lazyPage.tsx'

const WhatsNewDialog = lazyWindow(() => import('./Windows.ts').then(module => module.WhatsNewDialog), windowSaid("What's new in Kehikot"))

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

  const onOpenChange = (next: boolean) => {
    if (next) return
    setOpen(false)
    setFocus(null)
  }

  return <WhatsNewDialog open={open} items={items} onOpenChange={onOpenChange} load={notes} focus={focus} />
}

/* Drawn again only when its own props change, not on every render of the page around it (`dev/perf/renders.mjs`). */
export const WhatsNewHost = memo(WhatsNewHostNow)
