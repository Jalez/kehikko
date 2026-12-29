import { MESSAGE_TOOL_NAMES, OLDER_MESSAGE_DOOR, toolsForCaller } from 'kehikot-module-protocol'

/** A door caller's place, as far as the door's tools care: its step (2.124.0), and whether it only reads and its draft (2.126.0). */
export interface CallerPlace {
  step: unknown
  /** Protocol 2.138.0: the space this host started the caller in (`DoorPlace.startedIn`), which lists caller-space tools. */
  startedIn?: string[] | null
  prepare?: boolean
  draft?: { module: string; id: string; epic: string | null } | null
}

/** How a door's `tools/list` answer is read for its caller (2.126.0): the door's module, whether to ask the place whatever is listed, and what to keep of the listing. */
export interface ForCaller {
  module?: string
  ask?: boolean
  listed?(tools: readonly { annotations?: unknown }[]): void
}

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
