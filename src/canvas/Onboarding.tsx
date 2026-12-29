import { useCallback, useEffect, useRef, useState } from 'react'

import type { Canvas, Placement } from '@/shared/canvases.ts'
import { createCanvas } from '@/host/canvasesClient.ts'
import { placementsFor, type Available, type Layout } from '@/shared/layouts.ts'
import { introDue, seenEdit, spacesDue, spacesNews, underway, type LayoutsMode, type Onboarding, type OnboardingEdit, type TourStart } from '@/shared/onboarding.ts'
import { fetchOnboarding, onOpenIntro, onOpenLayouts, onOpenSaveLayout, onOpenTour, openTour, postOnboarding } from '@/host/onboardingClient.ts'
import { installOfficial } from '@/host/official.ts'
import { EXPLORING, NO_FACTS, type Facts } from '@/host/tourSteps.ts'
import { DuplicateKehikko } from './DuplicateKehikko.tsx'
import { lazyWindow, WindowMissing, windowSaid } from './lazyPage.tsx'
import type { CopyTake, ElsewhereKehikko } from '@/shared/fromProject.ts'
import { copyKehikko } from '@/host/fromProjectClient.ts'
import { whenNoDialog } from '@/host/dialogs.ts'
import type { Drawer } from './Tour.ts'
import { useGuide } from './useGuide.ts'

/**
 * Everything a person meets on their way in: the introduction (shown by
 * itself once), the tour, the layout picker and "save as a layout". Each is
 * opened from anywhere by an event (`src/shared/onboarding.ts`) — the "?" menu,
 * the footer’s + button, the empty canvas, the introduction's last slide — and
 * held here, once, beside the rest of the app's windows.
 *
 * The tour is a `Guide` (`Tour.ts`, `useGuide.ts`) held for the page's life, told the app's
 * facts whenever they change, and recording where it is through
 * `/host/onboarding`. A tour left running (the page reloaded part way) picks
 * up by itself; a paused one waits for Help → Continue tour.
 *
 * The windows and the tour are loaded when one is first needed (`Windows.ts`).
 */
const windows = () => import('./Windows.ts')
const IntroDialog = lazyWindow(() => windows().then((module) => module.IntroDialog), windowSaid('Introduction'))
const LayoutPicker = lazyWindow(() => windows().then((module) => module.LayoutPicker), windowSaid('New kehikko'))
const SaveLayoutDialog = lazyWindow(() => windows().then((module) => module.SaveLayoutDialog), windowSaid('Save as a layout'))
const TOUR_SAID = windowSaid('Tour')

const INSTALL_POLL_MS = 1500

export function OnboardingHost({
  project,
  open,
  registered,
  onMade,
  onFill,
  onInstalled,
  facts = NO_FACTS,
  drawer,
  layout = true,
}: {
  /** What the tour's waiting steps wait for: a project open, a space chosen, a kehikko made. */
  facts?: Facts
  /** How the tour is drawn; driver.js unless a test says otherwise. */
  drawer?: Drawer
  /** False where nothing is measured (a test). */
  layout?: boolean
  /** The open project, for its own layouts and for the new kehikko. */
  project: number | null
  /** The open kehikko: filled from the empty canvas, and the one saved as a layout. */
  open: Canvas | null
  /** What is registered here, id → name. */
  registered: ReadonlyMap<string, string>
  /** A kehikko was made from a layout: put it in the list and open it. */
  onMade(canvas: Canvas): void
  /** Put these containers on the open kehikko. */
  onFill(placements: Placement[]): void
  /** An install the picker started has finished: sweep the registry. */
  onInstalled(): void
}) {
  const [state, setState] = useState<Onboarding | null>(null)
  const [intro, setIntro] = useState(false)
  /* Whether the Introduction open now starts on "Introducing: Spaces". */
  const [news, setNews] = useState(false)
  const [picker, setPicker] = useState<LayoutsMode | null>(null)
  const [installing, setInstalling] = useState<ReadonlySet<string>>(new Set())
  const stateRef = useRef(state)
  stateRef.current = state

  const remember = useCallback((edit: OnboardingEdit) => {
    void postOnboarding(edit).then((got) => got && setState(got))
  }, [])
  const { guided, stopGuide, missing, setMissing } = useGuide({ facts, remember, drawer, layout })

  const tour = useCallback(
    (from: TourStart) => {
      const at = from === 'resume' ? (stateRef.current?.tour.step ?? null) : null
      guided((guide) => guide.start(at))
    },
    [guided],
  )

  /* Once, at start: the introduction opens by itself when this one has not
     been seen, or — for a person who used the app before spaces — on
     "Introducing: Spaces", once (`spacesDue`). At once, before anybody has
     begun anything — or after a window already standing has been answered,
     never on top of it. A tour left running picks up the same way. */
  useEffect(() => {
    let alive = true
    let stop = () => {}
    void fetchOnboarding().then((got) => {
      if (!alive) return
      setState(got)
      stateRef.current = got
      const opening = () => {
        if (!alive) return
        setNews(spacesNews(got))
        setIntro(true)
      }
      const then = introDue(got) || spacesDue(got) ? opening : underway(got) ? () => alive && tour('resume') : null
      if (!then) return
      stop = whenNoDialog(then)
    })
    return () => {
      alive = false
      stop()
    }
  }, [tour])

  useEffect(() => {
    const off = [
      onOpenIntro(() => {
        stopGuide()
        setNews(spacesNews(stateRef.current))
        setIntro(true)
      }),
      /* After whatever menu opened it has closed and given focus back. */
      onOpenTour((from) => setTimeout(() => tour(from), 0)),
      onOpenLayouts((mode) => setPicker(mode)),
    ]
    return () => off.forEach((one) => one())
  }, [tour, stopGuide])

  /* While something the picker asked for is installing, the official list is
     read again until it is not, and then the registry is swept — the same
     rhythm as the modules list. */
  const told = useRef(onInstalled)
  told.current = onInstalled
  useEffect(() => {
    if (installing.size === 0) return
    let alive = true
    // kehikot-polling: allow reads the install state only while a module is installing; there is no news of it
    const timer = setInterval(() => {
      void fetch('/host/official', { cache: 'no-store' })
        .then((response) => (response.ok ? response.json() : null))
        .then((body: { modules?: Array<{ id: string; installed: boolean; install?: { state: string } }> } | null) => {
          if (!alive || !body?.modules) return
          const still = body.modules.filter((one) => installing.has(one.id) && !one.installed && one.install?.state === 'installing')
          if (still.length === 0) {
            setInstalling(new Set())
            told.current()
          }
        })
        .catch(() => undefined)
    }, INSTALL_POLL_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [installing])

  const use = useCallback(
    async (layout: Layout, available: Available[], install: string[], name: string): Promise<string | null> => {
      /* Installed only on the press that named them: this one. */
      for (const id of install) {
        try {
          await installOfficial(id)
        } catch (error) {
          return (error as Error).message
        }
      }
      if (install.length) setInstalling(new Set(install))
      const placements = placementsFor(layout, available, new Set(install))
      if (picker === 'fill') {
        onFill(placements)
        return null
      }
      try {
        onMade(await createCanvas(name || undefined, project, placements))
        return null
      } catch (error) {
        return `The kehikko could not be made: ${(error as Error).message}.`
      }
    },
    [picker, project, onFill, onMade],
  )

  /* "From another project": the server copies (`server/projects/fromProject.ts`); nothing is installed here. */
  const copy = useCallback(
    async (from: ElsewhereKehikko, name: string, take: CopyTake): Promise<string | null> => {
      try {
        onMade((await copyKehikko({ from: from.id, into: project, name, take })).canvas)
        return null
      } catch (error) {
        return `The kehikko could not be made: ${(error as Error).message}`
      }
    },
    [project, onMade],
  )

  return (
    <>
      <IntroDialog
        open={intro}
        onOpenChange={(isOpen) => {
          setIntro(isOpen)
          const edit = isOpen ? null : seenEdit(state, news)
          if (edit) void postOnboarding(edit).then((got) => got && setState(got))
        }}
        news={news}
        onTour={() => openTour('over')}
        onExplore={() => setTimeout(() => guided((guide) => guide.point(EXPLORING)), 0)}
      />
      <LayoutPicker
        open={picker !== null}
        mode={picker ?? 'new'}
        onOpenChange={(isOpen) => !isOpen && setPicker(null)}
        project={project}
        registered={registered}
        onUse={use}
        onCopy={copy}
      />
      <SaveLayoutHost active={open} />
      <DuplicateKehikko project={project} onMade={onMade} />
      <WindowMissing open={missing} onOpenChange={setMissing} said={TOUR_SAID} />
    </>
  )
}

/** Keep the requested source even when another entry is active. */
function SaveLayoutHost({ active }: { active: Canvas | null }) {
  const [source, setSource] = useState<Canvas | null>(null)
  useEffect(() => onOpenSaveLayout(setSource), [])
  return (
    <SaveLayoutDialog
      open={source !== null}
      onOpenChange={(show) => { if (!show) setSource(null) }}
      kehikko={source && source.id === active?.id ? active : source}
    />
  )
}
