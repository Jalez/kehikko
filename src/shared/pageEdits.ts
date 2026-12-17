import { z } from 'zod'

import { SPACES_SEEN, stepId } from './onboarding.ts'
import { PINNED_MAX, targetSchema } from './pinnedPlaces.ts'
import { readsSchema } from './trackerReads.ts'
import { TRACKER_MODES, trackerNames } from './trackerSources.ts'

/*
 * What the page may ask of the host, held to its shape. The server parses these; the page only builds them, so it
 * imports their TYPES (from the file each is about) and never this file. Beside the shapes the page does parse they
 * were in its first load with nothing reading them: a bundler cannot tell that a `z.object(…)` call does nothing.
 */

/** A change the page asks for: pin a place, unpin one, repin a stale one to its nearest place, or put them in an order (every id, first first). */
export const pinEditSchema = z.union([
  z.object({ pin: targetSchema }).strict(),
  z.object({ unpin: z.number().int().positive() }).strict(),
  z.object({ repin: z.number().int().positive() }).strict(),
  z.object({ order: z.array(z.number().int().positive()).max(PINNED_MAX) }).strict(),
])
export type PinEdit = z.infer<typeof pinEditSchema>

const entryKeys = { tracker: z.enum(trackerNames), host: z.string().max(253), repo: z.string().max(400) }

/** What the page may ask of `POST /host/trackers`. One thing at a time. */
export const trackerEditSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('check'), input: z.string().max(600), tracker: z.enum(trackerNames).optional(), host: z.string().max(253).optional() }),
  z.object({
    kind: z.literal('add'),
    input: z.string().max(600),
    tracker: z.enum(trackerNames).optional(),
    host: z.string().max(253).optional(),
    default: z.boolean().optional(),
    list: z.boolean().optional(),
    /** For an owner-wide source: forks too. */
    forks: z.boolean().optional(),
  }),
  z.object({ kind: z.literal('remove'), ...entryKeys }),
  z.object({
    kind: z.literal('set'),
    ...entryKeys,
    default: z.boolean().optional(),
    list: z.boolean().optional(),
    off: z.boolean().optional(),
    /** On an owner-wide source: read its forks too. */
    forks: z.boolean().optional(),
    /** What its listing reads (Jalez/kehikko#318); null puts it back to everything, whole. */
    reads: readsSchema.nullable().optional(),
  }),
  z.object({ kind: z.literal('schedule'), every: z.number().int().min(0).max(1440) }),
  z.object({ kind: z.literal('mode'), mode: z.enum(TRACKER_MODES) }),
  z.object({ kind: z.literal('remotes'), on: z.boolean() }),
  /** The file will not read: set it aside as `.broken` and start fresh. */
  z.object({ kind: z.literal('fresh') }),
])
export type TrackerEdit = z.infer<typeof trackerEditSchema>

/** What may be changed in one POST: the introduction seen, and where the tour is. */
export const onboardingEditSchema = z
  .object({
    intro: z.literal('seen').optional(),
    spaces: z.enum(SPACES_SEEN).optional(),
    tour: z
      .object({ step: stepId.nullable(), paused: z.boolean().optional(), finished: z.boolean().optional() })
      .strict()
      .optional(),
  })
  .strict()
export type OnboardingEdit = z.infer<typeof onboardingEditSchema>
