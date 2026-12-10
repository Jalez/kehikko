/**
 * A module for `test/reload-host.test.ts`:
 *
 *     bun test/fixtures/reload/module.ts <id> [holds]
 *
 * It serves the protocol's doors on `PORT`; with `holds`, its manifest says it holds live sessions.
 * `POST /spawn` has its server run a program of its own (a shell, as far as a host can tell) and
 * answers its pid; `POST /orphan` one that is no longer under it, only in its group; `POST /ask` `{ url, body }` sends a request
 * from its own process, as an agent session of its would, and answers what came back.
 */
import { manifestSchema } from 'kehikot-module-protocol'
import { doorsFetch, establishBuild, launchHeaders } from 'kehikot-module-protocol/serve'

const [id, holds] = process.argv.slice(2)
if (!id) throw new Error('usage: module.ts <id>')

const manifest = manifestSchema.parse({
  kind: 'kehikot.module',
  protocol: 2,
  id,
  name: id.split('.').pop()!,
  version: '1.0.0',
  entry: '/app',
  modes: [{ id: 'main', label: 'Main' }],
  partless: 'A module for a test: nothing in it belongs to a part.',
  health: '/healthz',
  ...(holds ? { holds: ['live-sessions'] } : {}),
})
const doors = doorsFetch({ manifest, build: establishBuild({ version: '1', commit: null }), page: { title: id }, answer: () => null })

Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.PORT),
  fetch: async (request) => {
    const { pathname } = new URL(request.url)
    if (pathname === '/spawn' && request.method === 'POST') return new Response(String(Bun.spawn(['sleep', '300'], { stdio: ['ignore', 'ignore', 'ignore'] }).pid))
    if (pathname === '/orphan' && request.method === 'POST') return new Response(await new Response(Bun.spawn(['sh', '-c', 'sleep 300 >/dev/null 2>&1 & echo $!'], { stdio: ['ignore', 'pipe', 'ignore'] }).stdout).text())
    if (pathname === '/ask' && request.method === 'POST') {
      const { url, body } = (await request.json()) as { url: string; body: unknown }
      /* With the launch secret the host started it with, as an agent session of a module's carries its doors' headers. */
      return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...launchHeaders() }, body: JSON.stringify(body) })
    }
    return (await doors(request)) ?? new Response('', { status: 404 })
  },
})
