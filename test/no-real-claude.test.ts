import { describe, expect, test } from 'bun:test'
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { runClaude } from '../server/agents/register.ts'

/**
 * The suite never runs the real `claude` (`test/setup.ts`): the first one on PATH, for this process
 * and every host it spawns, is a stand-in that writes nothing but its own note.
 */
const onPath = () => Bun.which('claude', { PATH: process.env.PATH ?? '' })

describe('the test suite cannot run the real claude', () => {
  test('the claude on PATH is the stand-in, and running it changes nothing and is noticed', async () => {
    const found = onPath()
    expect(found).not.toBeNull()
    /* A few lines of shell, never the real binary, which is read here only if this fails. */
    expect(statSync(found!).size).toBeLessThan(1000)
    expect(readFileSync(found!, 'utf8')).toContain('The test suite never runs the real claude.')
    const ran = join(dirname(dirname(found!)), 'claude-ran')

    const said = await runClaude(['mcp', 'add', '--scope', 'user', '--transport', 'http', 'probe', 'http://127.0.0.1:1/mcp'])
    expect(said.ok).toBe(false)
    expect(said.said).toContain('The test suite never runs the real claude.')
    expect(readFileSync(ran, 'utf8')).toContain('mcp add --scope user --transport http probe http://127.0.0.1:1/mcp')
    /* Taken back, so the check after every test (`claudeNeverRan`) does not fail this one, which ran it on purpose. */
    rmSync(ran, { force: true })
    expect(existsSync(ran)).toBe(false)
  })

  test('a host this suite spawns inherits it', () => {
    const child = Bun.spawnSync(['sh', '-c', 'command -v claude'], { env: { ...process.env } })
    expect(child.stdout.toString().trim()).toBe(onPath()!)
  })
})
