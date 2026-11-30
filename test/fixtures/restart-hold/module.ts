/**
 * A work queue that holds restarts, for `test/restart-hold-host.test.ts`:
 *
 *     bun test/fixtures/restart-hold/module.ts <id>
 *
 * It serves the protocol's doors on `PORT`. The host's hold is always taken, and kept (`GET /held`: the
 * tokens of this process); `POST /release` `{ token, go }` asks the host `restart.release` as its server
 * would; `POST /withdraw` has its manifest no longer provide the service. `GET /pid` is its own process.
 */
import { manifestSchema, WORK_QUEUE } from 'kehikot-module-protocol'
import { askHost, doorsFetch, establishBuild } from 'kehikot-module-protocol/serve'

const id = process.argv[2]
if (!id) throw new Error('usage: module.ts <id>')

const doors = (provides: boolean) =>
  doorsFetch({
    manifest: manifestSchema.parse({
      kind: 'kehikot.module',
      protocol: 2,
      id,
      name: id.split('.').pop()!,
      version: '1.0.0',
      entry: '/app',
      modes: [{ id: 'main', label: 'Main' }],
      partless: 'A module for a test: nothing in it belongs to a part.',
      health: '/healthz',
      declares: { uses: ['app:restart'] },
      ...(provides ? { services: { [WORK_QUEUE]: { name: id, run: { test: 'run -- {command}' }, hold: '/api/hold' } } } : {}),
    }),
    build: establishBuild({ version: '1', commit: null }),
    page: { title: id },
    answer: () => null,
  })
let door = doors(true)
const held: string[] = []

Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.PORT),
  fetch: async (request) => {
    const { pathname } = new URL(request.url)
    if (pathname === '/pid') return new Response(String(process.pid))
    if (pathname === '/held') return Response.json(held)
    if (pathname === '/api/hold' && request.method === 'POST') {
      held.push(((await request.json()) as { token: string }).token)
      return Response.json({ held: true, ahead: 2, why: '' })
    }
    if (pathname === '/release' && request.method === 'POST') {
      return Response.json(await askHost('restart.release', (await request.json()) as { token: string; go: boolean }, { module: id }))
    }
    if (pathname === '/withdraw' && request.method === 'POST') {
      door = doors(false)
      return new Response('ok')
    }
    return (await door(request)) ?? new Response('', { status: 404 })
  },
})
