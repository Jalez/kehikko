/**
 * The answer to one MCP request, from the body the door sent. The door answers as plain JSON, or — when it sends
 * `notifications/tools/list_changed` along with the answer — as `text/event-stream`: `event: message` blocks whose
 * `data:` lines are JSON-RPC messages, notifications first. Both are allowed by the request's `accept`.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function mcpAnswer(text: string, id: number, contentType = ''): any {
  const stream = contentType.includes('text/event-stream') || /^\s*event:/.test(text)
  if (!stream) {
    try {
      return JSON.parse(text)
    } catch {
      return text
    }
  }
  const messages: { id?: unknown }[] = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue
    try {
      messages.push(JSON.parse(line.slice(5).trim()))
    } catch {
      /* not a message: skipped */
    }
  }
  const answer = messages.find((one) => one.id === id)
  if (!answer) throw new Error(`the event stream held no answer to request ${id} (${messages.length} message(s), none with that id): ${text.slice(0, 300)}`)
  return answer
}
