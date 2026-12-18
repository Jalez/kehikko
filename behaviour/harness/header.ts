/**
 * The world of `@world:header`: a container's header as `layoutOf` lays it out. A module's signal (protocol 2.197.0)
 * is drawn where the header decides what goes where, the rule the container's header is drawn from at every width and
 * fold. No host or page is needed to say where it is; the drawing is `canvas/PinnedRun.tsx` (with `form`).
 */
import type { HeaderItem } from 'kehikot-module-protocol'
import type { GherkinWorld as World } from 'kehikot-module-protocol/testing/gherkin'

import { layoutOf, modeFor, pinsFor, placesOf, roomFor, signalFormFor, type Fold, type HeaderLayout } from '../../src/host/headerOffer.ts'

export class Header implements World {
  items: HeaderItem[] = []
  layout: HeaderLayout | null = null
  problems(): string[] {
    return []
  }
  async end(): Promise<void> {}
  /** Where an item is: `row`, or the trigger whose menu holds it; every place it is drawn. */
  placesOf(id: string): string[] {
    return placesOf(this.layout!)
      .filter((one) => one.key === `item:${id}`)
      .map((one) => one.place)
  }
}

/** The layout `Container` works out: the rest of the header at the width the signal leaves it. */
export const layoutAt = (items: HeaderItem[], px: number, fold: Fold) => {
  const room = roomFor(px, items)
  return layoutOf({ items, frame: ['fold', 'settings', 'remove'] }, modeFor(room), pinsFor(room), fold, signalFormFor(px))
}

export const header = async () => new Header()
