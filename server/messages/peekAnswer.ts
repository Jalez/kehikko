import { LIMITS, messagePeekParams, messagePeekResult, type MessagePeekEntry } from 'kehikot-module-protocol'

/** A read's outcome as `messageRoutes.ts` answers one (its `MessageAsked`), spelled here so neither file imports the other. */
type Asked = { ok: true; data: unknown } | { ok: false; error: string }

/**
 * `messages.peek` (protocol 2.163.0): what several of a module's sessions may read, in ONE server question. Each token
 * is read as `messages.read` without `unread` reads it — nothing counted delivered, no cursor moved — so the module's
 * pass is checked once for all of them, where it was once per session (#548: 19 identical checks in a burst). A token
 * this host refuses says why in its own entry; the others are still answered.
 */
export async function peekAnswer(read: (token: string, limit: number) => Promise<Asked>, params: unknown): Promise<{ ok: true; data: unknown } | { ok: false; reason: 'failed'; error: string }> {
  const asked = messagePeekParams.safeParse(params ?? {})
  if (!asked.success) return { ok: false, reason: 'failed', error: `messages.peek: ${asked.error.issues[0]?.path.join('.') || 'params'} — ${asked.error.issues[0]?.message ?? 'malformed'}.`.slice(0, LIMITS.REASON) }
  const reads: MessagePeekEntry[] = []
  for (const token of asked.data.tokens) {
    const one = await read(token, asked.data.limit)
    reads.push(one.ok ? { token, ok: true, data: one.data as Extract<MessagePeekEntry, { ok: true }>['data'] } : { token, ok: false, why: one.error.slice(0, LIMITS.REASON) })
  }
  return { ok: true, data: messagePeekResult.parse({ reads }) }
}
