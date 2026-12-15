/* A module built on the protocol's `run()` (2.177.0), as the module host runs it in a Worker.
   Told by its env: FIXTURE_ID, FIXTURE_DIR (a git checkout), FIXTURE_MARKER (what onStop writes). */
import { writeFileSync } from 'node:fs'

import { MANIFEST_KIND, manifestSchema } from 'kehikot-module-protocol'
import { run } from 'kehikot-module-protocol/run'

const env = process.env
const id = env.FIXTURE_ID!
const manifest = manifestSchema.parse({
  kind: MANIFEST_KIND,
  protocol: 2,
  id,
  name: 'Fixture',
  entry: '/app',
  modes: [{ id: 'one', label: 'One' }],
  partless: 'It shows a page.',
})
console.log(`hello from ${id} on stdout`)
console.error(`hello from ${id} on stderr`)
await run({
  id,
  prefer: Number(env.PORT),
  timeoutMs: 300,
  dir: env.FIXTURE_DIR!,
  manifest,
  answer: (method, path) => (path === '/healthz' && method === 'GET' ? { status: 200, body: { ok: true, id } } : null),
  onStop: async () => {
    await new Promise((done) => setTimeout(done, 100))
    writeFileSync(env.FIXTURE_MARKER!, `onStop ran for ${id}`)
  },
})
