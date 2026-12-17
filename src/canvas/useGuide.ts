import { useCallback, useEffect, useRef, useState } from 'react'

import type { OnboardingEdit } from '@/shared/onboarding.ts'
import type { Facts } from '@/host/tour.ts'
import type { Drawer, Guide } from './Tour.ts'

interface GuideOptions {
  facts: Facts
  /** Records where the tour is. */
  remember(edit: OnboardingEdit): void
  drawer: Drawer | undefined
  layout: boolean
}

/** The tour, held for the page's life and loaded when it is first asked for (`OnboardingWindows.ts`). */
export function useGuide({ facts, remember, drawer, layout }: GuideOptions) {
  const factsRef = useRef(facts)
  factsRef.current = facts
  const guide = useRef<Guide | null>(null)
  /* Whether the tour's file could not be loaded when it was asked for. */
  const [missing, setMissing] = useState(false)
  /* The last thing asked of the tour: what is loaded late does only that, and nothing once the page has let go. */
  const asked = useRef(0)
  const guided = useCallback(
    (act: (guide: Guide) => void) => {
      const mine = ++asked.current
      if (guide.current) return act(guide.current)
      void import('./OnboardingWindows.ts').then(
        ({ Guide }) => {
          if (mine !== asked.current) return
          guide.current ??= new Guide({
            facts: () => factsRef.current,
            onStep: (step) => remember({ tour: { step } }),
            onPause: (step) => remember({ tour: { step, paused: true } }),
            onFinish: () => remember({ tour: { step: null, finished: true } }),
            drawer,
            layout,
          })
          act(guide.current)
        },
        () => mine === asked.current && setMissing(true),
      )
    },
    [drawer, layout, remember],
  )
  const stopGuide = useCallback(() => {
    asked.current += 1
    guide.current?.stop()
  }, [])
  useEffect(
    () => () => {
      stopGuide()
      guide.current = null
    },
    [stopGuide],
  )
  /* The facts moved — a project opened, an epic made: the tour looks again. */
  useEffect(() => {
    guide.current?.refresh()
  }, [facts.project, facts.projects, facts.epic, facts.parts, facts.kehikko])
  return { guided, stopGuide, missing, setMissing }
}
