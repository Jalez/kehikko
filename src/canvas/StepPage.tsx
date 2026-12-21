import { ChevronDown, ChevronRight, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { CONTENT_STEP_RECORD, contentStamp, type ModuleContext, type RecordRow } from 'kehikot-module-protocol'

import type { CanvasControls } from '@/host/ask.ts'
import type { RegistryView } from '@/host/registry.ts'
import { fetchStepPage, linkSaid, onStepShown, whenSaid, whoSaid, withLater, type StepAsked, type StepPageRead } from '@/host/stepRecord.ts'
import { framedAddress } from '@/host/theme.ts'
import { FramedView } from './FramedView.tsx'
import { IconButton } from './IconButton.tsx'

/**
 * A step's own page in the canvas (protocol 2.124.0): its record, read top to bottom, and the sections the modules
 * contribute beside it. Opened when the view is taken to a step (a jump, a taken offer). Over the canvas it starts
 * folded, one row.
 *
 * - A row is plain text: who, when, its one line, and `more` a press away. A link row adds what the tracker reading
 *   says of its ref. A Take back is shown as what it is, data; nothing here presses it.
 * - A section is the module's own page, framed on its own origin, laid out in the order the modules gave
 *   (`sectionsFor('step', …)` on the host). The page names no module: each is the registry's.
 * - New rows come with `content.changed` (`CONTENT_STEP_RECORD`) and are laid after the ones held. Nothing scrolls:
 *   the list grows at its foot, and native scroll anchoring keeps what the person reads where it is.
 */

export interface StepPageProps {
  project: number
  step: StepAsked
  /** Start folded: one row, the title. */
  folded?: boolean
  registry: RegistryView | null
  theme: 'light' | 'dark'
  context: ModuleContext
  canvas: CanvasControls | null
  onClose?(): void
  /** Reads the page; injectable for a test. */
  read?: typeof fetchStepPage
  now?: () => number
}

const stepKey = (step: StepAsked) => ('n' in step ? `${step.epic}#${step.n}` : `${step.epic}/${step.module}/${step.id}`)

function useStepPage({ project, step, folded: startFolded = false, registry, context, read = fetchStepPage, now = Date.now }: StepPageProps) {
  const [folded, setFolded] = useState(startFolded)
  const [page, setPage] = useState<StepPageRead | null>(null)
  const [trouble, setTrouble] = useState('')
  const pageRef = useRef<StepPageRead | null>(null)
  pageRef.current = page
  const key = stepKey(step)
  const stamp = contentStamp(context.content, { sources: [CONTENT_STEP_RECORD], epic: step.epic })

  /* The whole page for this step, once. */
  useEffect(() => {
    let live = true
    setPage(null)
    setTrouble('')
    void read(project, step).then((got) => {
      if (!live) return
      if (got && 'rows' in got) setPage(got)
      else setTrouble(got?.why ?? 'This step’s record could not be read just now.')
    })
    return () => void (live = false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project, key, read])

  /* New rows: only those after the last held. */
  useEffect(() => {
    const held = pageRef.current
    if (!held || !stamp) return
    let live = true
    const exact = { epic: held.step.epic, module: held.step.module, id: held.step.id }
    void read(project, exact, held.rows.at(-1)?.at ?? null).then((got) => {
      if (!live || !got || !('rows' in got)) return
      setPage((was) => (was ? { ...got, rows: withLater(was.rows, got.rows), earlier: was.earlier, links: { ...was.links, ...got.links } } : was))
    })
    return () => void (live = false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp])

  const nameOf = (module: string) => {
    const presence = registry?.presences.find((one) => one.id === module)
    return presence?.module?.name ?? presence?.name ?? null
  }
  const title = page ? `Step ${page.step.n}: ${page.step.title}` : 'Step'

  return { folded, setFolded, page, trouble, key, nameOf, title, now }
}

export function StepPage(props: StepPageProps) {
  const { registry, theme, context, canvas, onClose } = props
  const { folded, setFolded, page, trouble, key, nameOf, title, now } = useStepPage(props)

  return (
    <section className="bg-background flex min-h-0 min-w-0 flex-col text-xs" aria-label={title} data-step-page={key} data-step-folded={folded || undefined}>
      <div className="flex min-w-0 items-center gap-1.5 border-b px-2 py-1.5">
        <IconButton look="bare" aria-expanded={!folded} label={`${folded ? 'Unfold' : 'Fold'} ${title}`} className="text-muted-foreground hover:text-foreground shrink-0" data-step-fold onClick={() => setFolded((was) => !was)}>
          {folded ? <ChevronRight aria-hidden className="size-3.5" /> : <ChevronDown aria-hidden className="size-3.5" />}
        </IconButton>
        <h3 className="min-w-0 flex-1 truncate font-medium" title={title} data-step-title>
          {title}
        </h3>
        {page && folded ? (
          <span className="text-muted-foreground shrink-0" data-step-count>
            {page.rows.length} {page.rows.length === 1 ? 'row' : 'rows'}
          </span>
        ) : null}
        {onClose ? (
          <IconButton look="bare" label={`Close ${title}`} className="text-muted-foreground hover:text-foreground shrink-0" data-step-close onClick={onClose}>
            <X aria-hidden className="size-3.5" />
          </IconButton>
        ) : null}
      </div>
      {folded ? null : (
        <div className="min-h-0 flex-1 overflow-y-auto" data-step-body>
          {trouble ? <p className="text-muted-foreground p-2">{trouble}</p> : null}
          {!page && !trouble ? <p className="text-muted-foreground p-2">Reading the step’s record…</p> : null}
          {page ? (
            <>
              {page.earlier ? <p className="text-muted-foreground px-2 pt-1.5" data-step-earlier>Older rows are kept; the newest are shown.</p> : null}
              {page.rows.length === 0 ? <p className="text-muted-foreground p-2" data-step-empty>Nothing has been said or done on this step yet.</p> : null}
              <ol className="flex flex-col" aria-label="The step’s record">
                {page.rows.map((row) => (
                  <Row key={row.id} row={row} who={whoSaid(row, nameOf)} when={whenSaid(row.at, now())} link={linkSaid(row, page.links)} />
                ))}
              </ol>
              {page.sections.map((section) => (
                <Section key={`${section.module} ${section.id}`} section={section} registry={registry} theme={theme} context={context} canvas={canvas} />
              ))}
            </>
          ) : null}
        </div>
      )}
    </section>
  )
}

/**
 * The step's page over the canvas, after the view was taken to a step (an agent's jump, a taken offer): folded, one
 * row at the top right, never moving the view. Closed by its ×, by another step shown (it is replaced), and when the
 * project changes.
 */
export function StepDock({ project, ...rest }: Omit<StepPageProps, 'step' | 'folded' | 'onClose' | 'project'> & { project: number | null }) {
  const [shown, setShown] = useState<{ project: number; epic: string; n: number } | null>(null)
  useEffect(() => onStepShown((said) => setShown(said)), [])
  useEffect(() => setShown((was) => (was && was.project !== project ? null : was)), [project])
  if (!shown || shown.project !== project) return null
  return (
    <div className="fixed top-12 right-3 z-40 flex max-h-[60vh] w-[min(380px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-md border shadow-sm" data-step-dock>
      <StepPage key={`${shown.epic}#${shown.n}`} project={shown.project} step={{ epic: shown.epic, n: shown.n }} folded onClose={() => setShown(null)} {...rest} />
    </div>
  )
}

/** One row: who, when, its line; a link's reading; a Take back as data; `more` a press away. All text. */
function Row({ row, who, when, link }: { row: RecordRow; who: string; when: string; link: string | null }) {
  const [open, setOpen] = useState(false)
  return (
    <li className="flex min-w-0 flex-col gap-0.5 border-b px-2 py-1" data-step-row={row.id} data-step-kind={row.kind}>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
        <span className="font-medium" data-step-who>
          {who}
        </span>
        <time className="text-muted-foreground" dateTime={row.at} title={row.at} data-step-when>
          {when}
        </time>
        <span className="min-w-0 basis-full break-words" data-step-text>
          {row.text}
        </span>
      </div>
      {link ? (
        <span className="text-muted-foreground min-w-0 break-words" data-step-link>
          {link}
        </span>
      ) : null}
      {row.takeBack ? (
        <span className="text-muted-foreground" data-step-take-back={row.takeBack.op}>
          Can be taken back from its module.
        </span>
      ) : null}
      {row.more ? (
        <>
          <button type="button" aria-expanded={open} className="text-muted-foreground hover:text-foreground self-start underline-offset-2 hover:underline" data-step-more onClick={() => setOpen((was) => !was)}>
            {open ? 'Less' : 'More'}
          </button>
          {open ? (
            <p className="min-w-0 break-words whitespace-pre-wrap" data-step-more-text>
              {row.more}
            </p>
          ) : null}
        </>
      ) : null}
    </li>
  )
}

/** A section a module contributes: its title, and its page framed on its own origin while it is open. */
function Section({
  section,
  registry,
  theme,
  context,
  canvas,
}: {
  section: StepPageRead['sections'][number]
  registry: RegistryView | null
  theme: 'light' | 'dark'
  context: ModuleContext
  canvas: CanvasControls | null
}) {
  const [open, setOpen] = useState(true)
  const presence = registry?.presences.find((one) => one.id === section.module)
  const framed = presence?.condition === 'ready' ? presence.module : undefined
  const src = (() => {
    if (!framed) return null
    try {
      const base = new URL(framed.entry)
      const at = new URL(section.view, base)
      return at.origin === base.origin ? framedAddress(at.toString(), theme, Boolean(framed.build)) : null
    } catch {
      return null
    }
  })()
  return (
    <section className="flex min-w-0 flex-col border-b" aria-label={section.title} data-step-section={`${section.module} ${section.id}`}>
      <button type="button" aria-expanded={open} className="hover:bg-muted flex min-w-0 items-center gap-1.5 px-2 py-1 text-left font-medium" data-step-section-fold onClick={() => setOpen((was) => !was)}>
        {open ? <ChevronDown aria-hidden className="size-3 shrink-0" /> : <ChevronRight aria-hidden className="size-3 shrink-0" />}
        <span className="min-w-0 truncate">{section.title}</span>
      </button>
      {open ? (
        framed && src ? (
          <FramedView framed={framed} src={src} title={section.title} context={context} canvas={canvas} className="bg-card h-40 w-full border-0" marks={{ 'data-step-section-frame': section.module }} />
        ) : (
          <p className="text-muted-foreground px-2 pb-1.5" data-step-section-missing>
            Its module is not running here, so this part can't be shown now.
          </p>
        )
      ) : null}
    </section>
  )
}
