import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * The line the desktop app waits for.
 *
 * The app pipes the bundled host's stdout and leaves its waiting room the moment
 * it reads, for the port it chose,
 *
 *   the canvas is at http://127.0.0.1:<port>
 *
 * (`ready_line` in Jalez/kehikko-desktop's `src-tauri/src/ready.rs`). It is a
 * contract, not a sentence: reworded, the app falls back to polling
 * `/host/health` every 250 ms and starts slower, and nothing else says so. So
 * this pins the exact words, and that `/host/health` already answers when the
 * line is printed — the app asks it once on reading the line, to be sure.
 *
 * Changing the line means changing `ready_line` in the app first.
 */

const READY = (port: number) => `the canvas is at http://127.0.0.1:${port}`

const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'kehikko-ready-line-')))
const at = (name: string) => join(ROOT, name)
let child: ReturnType<typeof Bun.spawn> | null = null

afterAll(async () => {
  child?.kill()
  await child?.exited
  rmSync(ROOT, { recursive: true, force: true })
})

describe('the ready line', () => {
  test('the server prints it as written, once', () => {
    const source = readFileSync(join(import.meta.dir, '..', 'server', 'server.ts'), 'utf8')
    const line = 'console.log(`the canvas is at http://127.0.0.1:${server.port}`)'
    expect(source.split(line).length - 1).toBe(1)
  })

  test('a starting host prints it for its port, and is healthy by then', async () => {
    const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') })
    const port = probe.port ?? 0
    probe.stop(true)
    for (const dir of ['project', 'modules', 'versions', 'installed', 'logs']) mkdirSync(at(dir), { recursive: true })

    child = Bun.spawn(['bun', 'run', join(import.meta.dir, '..', 'server', 'server.ts')], {
      cwd: join(import.meta.dir, '..'),
      env: {
        ...process.env,
        PORT: String(port),
        CLAUDE_CONFIG: at('claude.json'),
        KEHIKOT_FRAME_DB: at('frame.sqlite'),
        KEHIKOT_MODULES_DIR: at('modules'),
        KEHIKOT_VERSIONS_DIR: at('versions'),
        KEHIKOT_INSTALLS_DIR: at('installed'),
        KEHIKOT_OFFICIAL_CACHE: at('official-modules.json'),
        KEHIKOT_MY_MODULES: at('my-modules.json'),
        KEHIKOT_LOGS_DIR: at('logs'),
        KEHIKOT_SEED_PROJECT: at('project'),
        KEHIKOT_OFFICIAL_LIST: 'off',
        KEHIKKO_RESTART_FILE: at('restart'),
        KEHIKOT_ORIGIN: '',
        KEHIKOT_ORIGINS: '',
      },
      stdout: 'pipe',
      stderr: 'ignore',
    })

    const reader = (child.stdout as ReadableStream<Uint8Array>).getReader()
    const decoder = new TextDecoder()
    let seen = ''
    let healthyAtLine: boolean | null = null
    const deadline = Date.now() + 25000
    while (Date.now() < deadline && healthyAtLine === null) {
      const { value, done } = await reader.read()
      if (done) break
      seen += decoder.decode(value, { stream: true })
      const lines = seen.split('\n')
      if (lines.slice(0, -1).some((l) => l.trim() === READY(port))) {
        healthyAtLine = (await fetch(`http://127.0.0.1:${port}/host/health`)).ok
      }
    }
    reader.releaseLock()
    expect(seen).toContain(READY(port))
    expect(healthyAtLine).toBe(true)
  }, 40000)
})
