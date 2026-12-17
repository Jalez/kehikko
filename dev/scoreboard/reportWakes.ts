import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { messageReadResult } from 'kehikot-module-protocol'
import { messageDelivery } from 'kehikot-module-protocol/serve'

import { AgentMessages, type Reader } from '../../server/messages/agentMessages.ts'
import { withdrawNotices } from '../../server/messages/withdraw.ts'
import { open } from '../../server/projects/canvases.ts'
import { addProject } from '../../server/projects/projects.ts'

/**
 * Redundant wakes: turns a conversation is started on only to be told what it read already (Jalez/kehikko#1066). The
 * issue's sequence, replayed over the real message store and the protocol's own delivery into a conversation. The
 * scoreboard's `redundantReportWakes` (`static.ts`), with a budget that only goes down.
 *
 * In one long turn four runs end at four moments and the queue tells the conversation of each; it reads two of the
 * results with the queue's tool and two in their logs, which it says; it waits for a last run, reads that, and ends
 * its turn. No run is left that it has not read, so every turn started after that is redundant.
 *
 * `before`: as it was. The agent's program was typed into while it worked and ran each line as a turn of its own after
 * the turn (the Codex module before 0.41.3), and a notice once sent stood.
 */

const AGENT = 'stand.one'
const QUEUE = 'stand.queue'
const SELF = { module: AGENT, session: 'c-one' }
const SECOND = 1_000

export async function reportWakes(as: 'before' | 'now' = 'now'): Promise<string[]> {
  const folder = mkdtempSync(join(tmpdir(), 'report-wakes-'))
  const db = open(join(folder, 'frame.sqlite'))
  try {
    const at = join(folder, 'project')
    mkdirSync(at)
    const added = addProject(db, at, 'project')
    if (!added.ok) throw new Error(added.why)
    const project = added.project.id
    let now = Date.parse('2026-12-17T16:24:00Z')
    const messages = new AgentMessages(db, () => now)
    const reader: Reader = { ...SELF, epic: null, parts: [], kehikko: null, space: null }

    let state: 'busy' | 'idle' = 'busy'
    const lines: string[] = []
    const turns: string[] = []
    const delivery = messageDelivery({
      module: AGENT,
      queues: as === 'before',
      sessions: () => [{ key: 'one', token: 'a'.repeat(32), own: true, state, wake: true, act: true }],
      type: (_key, text) => {
        if (state === 'idle') turns.push(text)
        else if (as === 'before') lines.push(text)
        else return false
        return true
      },
      now: () => now,
      safetyEveryMs: SECOND,
      read: async (_token, take) => {
        const said = take ? messages.deliver(project, reader) : { messages: messages.unread(project, reader), more: 0 }
        return { ok: true, data: messageReadResult.parse({ messages: said.messages, unread: take ? said.more : said.messages.length, you: { ...SELF, place: { epic: null, parts: [], kehikko: null } } }) }
      },
    })
    const pass = async (seconds: number) => {
      for (let one = 0; one < seconds; one += 1) {
        now += SECOND
        await delivery.tick()
      }
    }
    const tell = (body: string): number => {
      const sent = messages.send(project, { module: QUEUE, session: '', name: 'Queue', epic: null, parts: [], kehikko: null, space: null }, body, { session: SELF }, null, { kind: 'report', notice: true })
      if (!sent.ok) throw new Error(sent.why)
      return sent.id
    }

    const told: number[] = []
    for (const label of ['unit', 'types', 'e2e', 'lint']) {
      await pass(90)
      told.push(tell(`Run "${label}" passed (exit 0).`))
    }
    await pass(30)
    /* It reads all four, and the last run it waits for, which the queue therefore never tells it of. */
    if (as === 'now') withdrawNotices(db, project, QUEUE, SELF, told)
    await pass(60)
    /* Its turn ends; what its program kept is run, a turn each. */
    state = 'idle'
    turns.push(...lines.splice(0))
    await pass(120)
    return turns
  } finally {
    db.close()
    rmSync(folder, { recursive: true, force: true })
  }
}

if (import.meta.main) for (const as of ['before', 'now'] as const) console.log(`${as}: ${(await reportWakes(as)).length} redundant turns`)
