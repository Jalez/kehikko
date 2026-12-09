import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { CONTENT_MESSAGES, contentStamp, type ContentChange } from 'kehikot-module-protocol'

import { StepNews } from '../server/agents/stepStatus.ts'
import { Contents } from '../server/projects/content.ts'

/*
 * #548: a module reading `messages.mine` re-reads on news (`CONTENT_MESSAGES`, protocol 2.146.0), never on a timer. The
 * host tells it wherever it tells its own page (`wakes.messagesChanged`), at most once a second per project, and keeps
 * every topic's revision in memory only: a burst of news writes no file (antivirus on work machines scans each one).
 */

/** Every file and folder under `at`, with its size and modification time. */
function snapshot(at: string): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    let entries: string[]
    try {
      entries = readdirSync(dir)
    } catch {
      return
    }
    for (const name of entries.sort()) {
      const full = join(dir, name)
      const stat = statSync(full)
      out.push(`${full} ${stat.size} ${stat.mtimeMs}`)
      if (stat.isDirectory()) walk(full)
    }
  }
  walk(at)
  return out
}

describe('news of messages', () => {
  test('a burst of messages is one announcement under CONTENT_MESSAGES, and writes no file', () => {
    const project = mkdtempSync(join(tmpdir(), 'messages-news-'))
    const machine = dirname(process.env.KEHIKOT_MODULES_DIR ?? project)
    try {
      const told: ContentChange[][] = []
      const contents = new Contents({ told: (_root, changes) => void told.push(changes) })
      const news = new StepNews((root, source, epic) => void contents.announce(root, source, epic), () => 0, CONTENT_MESSAGES)
      const before = [snapshot(project), snapshot(machine)]
      for (let n = 0; n < 200; n += 1) news.moved(project, null)
      news.close()
      expect([snapshot(project), snapshot(machine)]).toEqual(before)
      expect(told).toHaveLength(1)
      expect(told[0]).toEqual([expect.objectContaining({ source: CONTENT_MESSAGES, epic: null })])
      /* A reader of messages sees its stamp move; a reader of anything else does not. */
      expect(contentStamp(contents.of(project), { sources: [CONTENT_MESSAGES] })).not.toBe('')
      expect(contentStamp(contents.of(project), { sources: ['kehikot.other'] })).toBe('')
    } finally {
      rmSync(project, { recursive: true, force: true })
    }
  })

  test('the server tells it from the same news that wakes the page about messages', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
    expect(source).toContain('new StepNews((root, source, epic) => void contents.announce(root, source, epic), Date.now, CONTENT_MESSAGES)')
    expect(source).toContain('if (messagesRoot) messagesNews.moved(messagesRoot, null)')
  })
})
