/*
 * The agent sessions of `dev/perf/start-holds.ts`, in a process of their own so that their work is not the bench's:
 * each session keeps one connection per door, and after a restart of the host they all come back at once, trying again
 * with the wait doubling, as an agent program does. Connections are reused; nothing here opens one per request.
 *
 *     bun dev/perf/start-holds-agents.ts <origin> <sessions> <door paths, comma-separated>
 */
const [origin, sessions, doors] = process.argv.slice(2) as [string, string, string]
const HEADERS = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }

async function ask(path: string, id: number, method: string, params?: unknown): Promise<boolean> {
  const answer = await fetch(`${origin}${path}`, { method: 'POST', headers: HEADERS, body: JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }) }).catch(() => null)
  if (!answer) return false
  await answer.text().catch(() => '')
  return answer.ok
}

async function connect(path: string): Promise<void> {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (await ask(path, 0, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'bench', version: '1' } })) break
    await Bun.sleep(1_000 * 2 ** attempt)
  }
  for (let attempt = 0; attempt < 3 && !(await ask(path, 1, 'tools/list')); attempt += 1) await Bun.sleep(250)
}

await Promise.all(Array.from({ length: Number(sessions) }, () => doors.split(',').map(connect)).flat())
console.log('connected')
