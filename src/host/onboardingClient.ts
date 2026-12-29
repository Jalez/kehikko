import type { Canvas } from '../shared/canvases.ts'
import { forgetRead, hostRead, keepRead } from './hostRead.ts'
import { onboardingSchema, type LayoutsMode, type Onboarding, type OnboardingEdit, type TourStart } from '../shared/onboarding.ts'

/** The page's requests about the introduction, and opening it, the tour and the layouts. The record is `onboarding.ts`. */

/** Read once per page load, whoever asks (`hostRead`); afresh with `fresh` — the Help menu opened. */
export async function fetchOnboarding(signal?: AbortSignal, fresh = false): Promise<Onboarding | null> {
  try {
    return await hostRead(
      'onboarding',
      async () => {
        const response = await fetch('/host/onboarding', { cache: 'no-store' })
        /* An older host has no such route: nothing is shown by itself, and nothing is kept. */
        if (!response.ok) throw new Error(`the host answered ${response.status}`)
        return onboardingSchema.parse(await response.json())
      },
      { signal, fresh },
    )
  } catch {
    return null
  }
}

export async function postOnboarding(edit: OnboardingEdit): Promise<Onboarding | null> {
  try {
    const response = await fetch('/host/onboarding', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(edit),
    })
    if (!response.ok) return null
    const state = onboardingSchema.parse(await response.json())
    keepRead('onboarding', state)
    return state
  } catch {
    forgetRead('onboarding')
    return null
  }
}

const OPEN_INTRO = 'kehikot:open-intro'

const OPEN_TOUR = 'kehikot:open-tour'

const OPEN_LAYOUTS = 'kehikot:open-layouts'

export function openIntro(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(OPEN_INTRO))
}

export function openTour(from: TourStart = 'over'): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OPEN_TOUR, { detail: from }))
}

export function openLayouts(mode: LayoutsMode = 'new'): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OPEN_LAYOUTS, { detail: mode }))
}

export function onOpenIntro(then: () => void): () => void {
  window.addEventListener(OPEN_INTRO, then)
  return () => window.removeEventListener(OPEN_INTRO, then)
}

export function onOpenTour(then: (from: TourStart) => void): () => void {
  const listener = (event: Event) => then(((event as CustomEvent).detail as TourStart) ?? 'over')
  window.addEventListener(OPEN_TOUR, listener)
  return () => window.removeEventListener(OPEN_TOUR, listener)
}

export function onOpenLayouts(then: (mode: LayoutsMode) => void): () => void {
  const listener = (event: Event) => then(((event as CustomEvent).detail as LayoutsMode) ?? 'new')
  window.addEventListener(OPEN_LAYOUTS, listener)
  return () => window.removeEventListener(OPEN_LAYOUTS, listener)
}

const OPEN_SAVE_LAYOUT = 'kehikot:open-save-layout'

/** "Save this kehikko as a layout…", for the chosen entry. */
export function openSaveLayout(canvas: Canvas): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(OPEN_SAVE_LAYOUT, { detail: canvas }))
}

export function onOpenSaveLayout(then: (canvas: Canvas) => void): () => void {
  const receive = (event: Event) => then((event as CustomEvent<Canvas>).detail)
  window.addEventListener(OPEN_SAVE_LAYOUT, receive)
  return () => window.removeEventListener(OPEN_SAVE_LAYOUT, receive)
}

const DUPLICATE = 'kehikot:duplicate-kehikko'

/** "Duplicate this kehikko…", for the chosen entry (`DuplicateKehikko.tsx`). */
export function duplicateKehikko(canvas: Canvas): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(DUPLICATE, { detail: canvas }))
}

export function onDuplicateKehikko(then: (canvas: Canvas) => void): () => void {
  const receive = (event: Event) => then((event as CustomEvent<Canvas>).detail)
  window.addEventListener(DUPLICATE, receive)
  return () => window.removeEventListener(DUPLICATE, receive)
}
