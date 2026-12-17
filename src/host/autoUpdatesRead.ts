import { PAGE_SAYS } from '@/shared/pageSpare.ts'
import { z } from 'zod'

import type { AutoTold, AutoWait } from '../shared/autoUpdates.ts'

/** What `GET /host/updates` says of the automatic updates (`auto`), read as the page reads it. */

const autoWaitSchema = z.object({
  until: z.enum(['off-screen', 'stopped', 'app', 'pinned', 'held', 'retry', 'bundle']),
  target: z.string().nullable(),
  detail: z.string().nullable(),
  shells: z.boolean().optional(),
  page: z.enum(PAGE_SAYS).optional(),
  live: z.object({ sessions: z.number(), busy: z.number() }).optional(),
  major: z.boolean().optional(),
}) satisfies z.ZodType<AutoWait>

/** Mirrors `AutoTold` in `autoUpdates.ts`. A wait a later host words differently is dropped. */
export const autoToldSchema = z.object({
  on: z.boolean(),
  waiting: z.record(z.string(), autoWaitSchema.nullable().catch(null)).transform((all) =>
    Object.fromEntries(Object.entries(all).filter((one): one is [string, z.infer<typeof autoWaitSchema>] => one[1] !== null)),
  ),
  updated: z
    .array(z.object({ id: z.string(), name: z.string(), from: z.string().nullable(), to: z.string(), at: z.string(), major: z.boolean(), back: z.boolean().optional() }))
    .default([]),
}) satisfies z.ZodType<AutoTold, z.ZodTypeDef, unknown>
