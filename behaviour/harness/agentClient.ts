/**
 * An agent program's connection to one MCP door, kept as Claude Code 2.1.351 keeps it (its own logs of 2026-12-17,
 * #801): when it drops, up to five attempts with the wait doubling between them; `tools/list` tried three times; and a
 * door whose list failed is given up, "connected, but listing their tools failed", until a person types
 * `/mcp reconnect`. Its waits are a tenth of Claude Code's (1, 2, 4, 8 s), so a module start of 2.5 s stands for one of 25.
 */
import { JSON_HEADERS } from './screens.ts'
import { mcpAnswer } from './mcpAnswer.ts'
import type { Host } from './host.ts'

const ATTEMPTS = 5
const FIRST_WAIT_MS = 100
const LIST_WAITS_MS = [25, 50]

export class AgentClient {
  /** The names of the tools it has from the door; empty when it has none. */
  tools: string[] = []
  /** Why it has none, when it gave up. */
  gaveUp: string | null = null

  constructor(
    private readonly host: Host,
    /** The door's path: `/mcp`, or a module's `/m/<id>/mcp`. */
    private readonly door: string,
  ) {}

  private async ask(id: number, method: string, session: string | null, params?: unknown): Promise<{ session: string | null; result: Record<string, unknown> }> {
    const response = await fetch(`${this.host.api}${this.door}`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, accept: 'application/json, text/event-stream', ...(session ? { 'mcp-session-id': session } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }),
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`${method} answered ${response.status}: ${text.slice(0, 200)}`)
    const answered = mcpAnswer(text, id, response.headers.get('content-type') ?? '')
    if (typeof answered === 'string' || !answered.result) throw new Error(`${method} was not answered: ${text.slice(0, 200)}`)
    return { session: response.headers.get('mcp-session-id'), result: answered.result as Record<string, unknown> }
  }

  /** Connects, and lists the door's tools. Never throws: what it came to is `tools` and `gaveUp`. */
  async connect(): Promise<void> {
    this.tools = []
    this.gaveUp = null
    let session: string | null = null
    for (let attempt = 1; ; attempt += 1) {
      try {
        session = (await this.ask(0, 'initialize', null, { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'behaviour', version: '1' } })).session
        break
      } catch (error) {
        this.gaveUp = `gave up after ${attempt} attempts: ${(error as Error).message}`
        if (attempt === ATTEMPTS) return
        await Bun.sleep(FIRST_WAIT_MS * 2 ** (attempt - 1))
      }
    }
    for (const wait of [...LIST_WAITS_MS, null]) {
      try {
        const { result } = await this.ask(1, 'tools/list', session)
        this.tools = (result.tools as { name: string }[]).map((tool) => tool.name)
        this.gaveUp = null
        return
      } catch (error) {
        this.gaveUp = `connected, but listing its tools failed: ${(error as Error).message}`
        if (wait !== null) await Bun.sleep(wait)
      }
    }
  }
}
