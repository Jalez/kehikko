import { z } from 'zod'
import { kehikkoSettingsAnswerSchema } from './kehikkoSettings.ts'

export const projectPrimarySchema = z.object({
  project: z.number(),
  name: z.string(),
  choices: z.array(z.object({ module: z.string(), name: z.string() })),
  target: z.string().nullable(),
  rows: z.array(z.object({
    id: z.number(), space: z.string(), key: z.string(), name: z.string(),
    primary: z.string().nullable(), secondary: z.string().nullable(), tertiary: z.string().nullable().optional(),
    status: z.enum(['change', 'already', 'missing', 'full', 'secondary', 'tertiary', 'unavailable']),
  })),
  applied: z.array(z.object({ id: z.number(), space: z.string(), answer: kehikkoSettingsAnswerSchema })),
})
export type ProjectPrimary = z.infer<typeof projectPrimarySchema>
