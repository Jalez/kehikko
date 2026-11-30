import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { expect, test } from 'bun:test'
import { join } from 'node:path'

/*
 * The stand-in agent's page while its server does not answer: it says so, and throws nothing. A page asks
 * twice a second, so one of its requests is out whenever the canvas is reloaded or its module stopped, and
 * WebKit ends that with "TypeError: Load failed": unguarded, it was an error of the page in
 * `dev/adopt.drive.mjs`, by the machine's pace. In a process of its own: a rejection nobody took fails it.
 */
const CASE = process.env.AGENT_STANDIN_PAGE

if (!CASE) {
  for (const which of ['list', 'conversation'])
    test(`its ${which} says that its server does not answer, and throws nothing`, () => {
      const run = Bun.spawnSync([process.execPath, 'test', import.meta.path], { env: { ...process.env, AGENT_STANDIN_PAGE: which }, stdout: 'pipe', stderr: 'pipe' })
      const out = `${run.stdout.toString()}${run.stderr.toString()}`
      if (run.exitCode !== 0) console.error(out)
      expect(run.exitCode).toBe(0)
      expect(out).toMatch(/\b1 pass/)
    }, 30_000)
} else {
  test('drawn', async () => {
    GlobalRegistrator.register({ url: `http://127.0.0.1:1/app${CASE === 'conversation' ? '?session=h-1' : ''}` })
    const thrown: unknown[] = []
    process.on('unhandledRejection', (error) => thrown.push(error))
    document.body.innerHTML = '<div id="said">…</div>'
    ;(window as unknown as { __agent: unknown }).__agent = { id: 'stand.agent', name: 'Helper', origins: ['http://127.0.0.1:1'] }
    let asked = 0
    globalThis.fetch = (async () => {
      asked += 1
      throw new TypeError('Load failed')
    }) as unknown as typeof fetch
    await import(join(import.meta.dir, 'fixtures/agent-standin/page.ts'))
    await Bun.sleep(1200)
    expect(asked).toBeGreaterThan(0)
    expect(document.getElementById('said')!.textContent).toBe('Helper is not answering.')
    expect(thrown).toEqual([])
    await GlobalRegistrator.unregister()
  })
}
