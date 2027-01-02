import { LIMITS } from 'kehikot-module-protocol'
import { trackerDecisionSchema, trackerTargetRef } from '../../../src/shared/trackerDecision.ts'
import { isReservedId } from '../../../src/shared/hostIds.ts'
import { trackerTargetId } from '../../inbox/trackerDecisions.ts'
import { doorTool } from '../tool.ts'

export const askTrackerDecision = doorTool({
  name: 'ask_tracker_decision',
  schema: {
    description: 'Ask your person for a decision on up to five tracker items, in your Inbox. '
      + 'Use a short action label without item numbers or counts. For a merge, supply the reviewed full head SHA. '
      + 'A verified merge, closure or changed head takes that item out of the question. '
      + 'For an issue, use condition closed only when its closure settles the question. '
      + 'An external update never grants approval. Apply a reply only to the exact items and revisions it names, after checking them again.',
    annotations: { title: 'Ask about tracker items', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        label: { type: 'string', maxLength: LIMITS.ACTIVITY_LABEL },
        targets: {
          type: 'array', minItems: 1, maxItems: 5,
          items: {
            type: 'object',
            properties: {
              tracker: { enum: ['github', 'gitlab'] },
              host: { type: 'string' },
              repo: { type: 'string', description: 'Full repository path, including its owner or group.' },
              number: { type: 'integer', minimum: 1 },
              condition: { enum: ['merged', 'closed'] },
              revision: { type: 'string', description: 'Required for merged. Full reviewed head SHA.' },
            },
            required: ['tracker', 'host', 'repo', 'number', 'condition'],
          },
        },
      },
      required: ['label', 'targets'],
    },
  },
  async run({ door }, args) {
    const { here, inbox } = door
    const refuse = (text: string) => ({ text, failed: true as const })
    if (!inbox || here?.via !== 'token' || !here.module || !here.conversation || here.conversation.length > LIMITS.SHOW_ID || isReservedId(here.module))
      return refuse('A tracker decision needs a known agent conversation.')
    const { module, conversation: session, project } = here
    if (inbox.muted().includes(module)) return refuse('The person turned off this module’s Inbox.')
    const label = typeof args.label === 'string' ? args.label.trim() : ''
    const parsed = trackerDecisionSchema.safeParse(args.targets)
    if (!label || label.length > LIMITS.ACTIVITY_LABEL || !parsed.success || parsed.data.some((target) => target.outcome))
      return refuse('Supply a short action label and valid tracker targets with their resolving condition.')
    const refs = parsed.data.map(trackerTargetRef)
    if (refs.some((ref) => ref.length > LIMITS.REF)) return refuse('A tracker reference is too long for the project’s tracker reader.')
    if (`${label} (${refs.join(', ')})`.length > LIMITS.ACTIVITY_QUESTION)
      return refuse('Shorten the label or ask about fewer tracker items so the whole question fits.')
    if (new Set(parsed.data.map(trackerTargetId)).size !== parsed.data.length) return refuse('List each tracker item once.')
    const name = (await door.seen()).find((one) => one.id === module)?.name ?? module
    const { item, rev } = inbox.askTrackerDecision(project.id, {
      module, name, session, label,
      place: { ...(here.epic ? { epic: here.epic, parts: here.parts } : {}), ...(here.key ? { kehikko: here.key } : {}), ...(here.space ? { space: here.space } : {}) },
    }, parsed.data)
    door.inboxChanged?.(project.id, rev)
    return { text: `Asked in the Inbox (${module}/${item.id}). Tracker updates will narrow or settle the question.`, failed: false }
  },
})
