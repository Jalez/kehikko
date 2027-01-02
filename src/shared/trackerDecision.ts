import { spellTrackerRef } from 'kehikot-module-protocol'
import { z } from 'zod'

export const fullTrackerRevision = /^(?:[a-f\d]{40}|[a-f\d]{64})$/i

export const trackerTargetSchema = z.object({
  tracker: z.enum(['github', 'gitlab']),
  host: z.string().max(253).regex(/^[a-z\d]+(?:[.-][a-z\d]+)*$/i),
  repo: z.string().max(100).regex(/^[\w.-]+(?:\/[\w.-]+)+$/).refine((repo) => repo.split('/').every((part) => part !== '.' && part !== '..')),
  number: z.number().int().positive().safe(),
}).and(z.discriminatedUnion('condition', [
  z.object({ condition: z.literal('merged'), revision: z.string().regex(fullTrackerRevision) }),
  z.object({ condition: z.literal('closed') }),
]))

export const trackerDecisionSchema = z.array(trackerTargetSchema.and(z.object({
  outcome: z.enum(['merged', 'closed', 'revision changed']).optional(),
}))).min(1).max(5)
export type TrackerTarget = z.infer<typeof trackerDecisionSchema>[number]

export const trackerTargetKind = (target: TrackerTarget) => target.condition === 'merged' ? 'change' : 'issue'

export const trackerTargetRef = (target: TrackerTarget) =>
  spellTrackerRef({ ...target, kind: trackerTargetKind(target), isDefault: false })

export function trackerTargetUrl(target: TrackerTarget) {
  const section = target.tracker === 'github'
    ? target.condition === 'merged' ? 'pull' : 'issues'
    : target.condition === 'merged' ? '-/merge_requests' : '-/issues'
  return `https://${target.host}/${target.repo}/${section}/${target.number}`
}
