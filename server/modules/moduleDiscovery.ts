import { MESSAGE_TOOL_NAMES, OLDER_MESSAGE_DOOR, toolsForCaller } from 'kehikot-module-protocol'

import type { CallerPlace, ForCaller } from './moduleProxy.ts'

/** One JSON-RPC answer with its `result.tools` held to `toolsForCaller`. */
export function filteredMessage(message: unknown, place: CallerPlace | null, how: ForCaller = {}): unknown {
  if (typeof message !== 'object' || message === null) return message
  const result = (message as { result?: unknown }).result
  if (typeof result !== 'object' || result === null || !Array.isArray((result as { tools?: unknown }).tools)) return message
  const tools = (result as { tools: { name?: unknown; description?: unknown; acts?: unknown; annotations?: unknown }[] }).tools
  how.listed?.(tools)
  // Older providers still advertise the protocol forwarders. Keep same-named independent tools
  // and leave the full list above for permission checks on cached calls.
  const visible = tools.filter((tool) => !(typeof tool?.description === 'string' && tool.description.startsWith(OLDER_MESSAGE_DOOR)
    && MESSAGE_TOOL_NAMES.some(name => name === tool.name)))
  return { ...(message as object), result: { ...(result as object), tools: toolsForCaller(visible, place as Parameters<typeof toolsForCaller>[1], how.module) } }
}
