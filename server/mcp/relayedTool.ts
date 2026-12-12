/**
 * A module's tool, made fit to be listed through this host's door (Jalez/kehikko#801), or null.
 *
 * An MCP client checks the WHOLE `tools/list` answer against the protocol's shape: one tool whose `inputSchema` is not
 * `{ type: 'object', … }`, whose `outputSchema` is not one, or whose `annotations` hold something other than a title and
 * true/false hints, fails the list — and Claude Code then says the door is "connected, but listing their tools failed"
 * and never asks again. The relayed tools (`lateDoors.ts`) are other programs' words: one module's odd tool took every
 * tool of the kehikko door away from a session for hours, while its calls still worked.
 *
 * So each relayed tool is kept only in the shape the protocol takes: a name of letters, digits, `_` and `-` (what a
 * model's tool name may be; the relayed name is `<door>__<tool>`), a text description, an object `inputSchema`, an
 * object `outputSchema` when it has one, and of its annotations only a text `title` and the four true/false hints.
 * A tool that cannot be made so is left out. Pure.
 */

/** A module's tool as this host relays it (`lateDoors.ts`). */
export interface LateTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: Record<string, unknown>
}

const NAME = /^[A-Za-z0-9_-]{1,64}$/
const HINTS = ['readOnlyHint', 'destructiveHint', 'idempotentHint', 'openWorldHint'] as const

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A schema the protocol takes for a tool's input or output: an object schema, its `properties` an object when said. */
function objectSchema(v: unknown): Record<string, unknown> | null {
  if (!isObject(v) || v.type !== 'object') return null
  if (v.properties !== undefined && !isObject(v.properties)) return null
  if (v.required !== undefined && !(Array.isArray(v.required) && v.required.every((one) => typeof one === 'string'))) return null
  return v
}

export function relayedTool(raw: unknown): LateTool | null {
  if (!isObject(raw) || typeof raw.name !== 'string' || !NAME.test(raw.name)) return null
  const inputSchema = objectSchema(raw.inputSchema)
  if (!inputSchema) return null
  const out: LateTool & { outputSchema?: Record<string, unknown> } = {
    name: raw.name,
    description: typeof raw.description === 'string' ? raw.description : '',
    inputSchema,
  }
  if (raw.outputSchema !== undefined) {
    const outputSchema = objectSchema(raw.outputSchema)
    if (outputSchema) out.outputSchema = outputSchema
  }
  if (isObject(raw.annotations)) {
    const kept: Record<string, unknown> = {}
    if (typeof raw.annotations.title === 'string') kept.title = raw.annotations.title
    for (const hint of HINTS) if (typeof raw.annotations[hint] === 'boolean') kept[hint] = raw.annotations[hint]
    if (Object.keys(kept).length) out.annotations = kept
  }
  return out
}
