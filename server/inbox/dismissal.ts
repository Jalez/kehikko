import { agentSessionRefSchema, type AgentSessionRef } from 'kehikot-module-protocol'
import { isAnswered, type Entry } from '../../src/shared/inbox.ts'
import { hostSay } from '../messages/hostMessages.ts'
import type { Inbox, DismissKey } from './inbox.ts'

import { writeTargets } from './writeTo.ts'

interface Delivery {
  inbox: Inbox
  known(project: number): readonly AgentSessionRef[]
  messages?: Parameters<typeof hostSay>[0]['messages']
  messagesChanged?(project: number, to: AgentSessionRef): void
}

/** One private report per conversation per press. Never infer ownership from a place or reply address. */
export function dismissFromPage(deps: Delivery, project: number, keys: DismissKey[]): number {
  const known = writeTargets(deps.known(project))
  const wake: AgentSessionRef[] = []
  const { changed } = deps.inbox.dismissFromPage(project, keys, entries => {
    const groups = new Map<string, { to: AgentSessionRef; ids: string[] }>()
    for (const entry of entries) {
      const to = owner(entry)
      if (!to || !known(to)) continue
      const key = JSON.stringify(to)
      const group = groups.get(key) ?? { to, ids: [] as string[] }
      group.ids.push(entry.id)
      groups.set(key, group)
    }
    for (const { to, ids } of groups.values()) {
      const body = 'The person dismissed the following Inbox items. This gives no answer or approval. Resend only if you still need an answer. IDs ' + JSON.stringify(ids)
      if (deps.messages) hostSay({ messages: deps.messages, changed: () => wake.push(to) }, project, to, body)
    }
  })
  for (const to of wake) deps.messagesChanged?.(project, to)
  return changed
}

function owner(entry: Entry): AgentSessionRef | null {
  if (entry.origin !== 'activity' || !entry.session || isAnswered(entry)) return null
  const to = entry.question?.to
  if (to && (to.module !== entry.module || to.session !== entry.session)) return null
  const parsed = agentSessionRefSchema.safeParse({ module: entry.module, session: entry.session })
  return parsed.success ? parsed.data : null
}
