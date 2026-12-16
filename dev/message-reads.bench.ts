/**
 * What reading a project's messages costs (`AgentMessages.read`, `unread`), with as many kept as the protocol allows
 * (`LIMITS.MESSAGES_KEPT`): `bun dev/message-reads.bench.ts`. Prints ms per read, cold (first) and warm.
 */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LIMITS } from 'kehikot-module-protocol'

import { AgentMessages } from '../server/messages/agentMessages.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'

const now = Date.now()
const db = open(':memory:')
const folder = realpathSync(mkdtempSync(join(tmpdir(), 'message-reads-')))
const added = addProject(db, folder, 'bench')
if (!added.ok) throw new Error(added.why)
const project = added.project.id
const store = new AgentMessages(db, () => now)
const sender = (module: string, session: string) => ({ module, session, name: module, epic: 'methods', parts: [], kehikko: 'writing' })
for (let i = 0; i < LIMITS.MESSAGES_KEPT; i++) store.send(project, sender('x.alpha', `s${i % 20}`), `message ${i} `.repeat(20), i % 3 ? { project: true } : { module: 'x.beta' }, null)
const reader = { module: 'x.beta', session: 'reader', epic: 'methods', parts: [], kehikko: 'writing' }
const time = (label: string, run: () => unknown, n = 50) => {
  const first = performance.now()
  run()
  const cold = performance.now() - first
  const start = performance.now()
  for (let i = 0; i < n; i++) run()
  console.log(`${label}: cold ${cold.toFixed(2)} ms, warm ${((performance.now() - start) / n).toFixed(2)} ms per read`)
}
time('read latest 20', () => store.read(project, reader as never, { unread: false, limit: 20 }))
time('unread', () => store.unread(project, reader as never))
rmSync(folder, { recursive: true, force: true })
