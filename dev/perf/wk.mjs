/*
 * The WKWebView driver (`dev/perf/wk/perf.swift`) as the few calls of a Playwright page the benchmark makes:
 * `goto`, `reload`, `evaluate(fn, arg)`, `waitForFunction(fn, arg, { timeout, polling })`, and `close`.
 * Clicks and typing are Playwright's alone; the benchmark measures starts and idle in this engine.
 */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

export async function openWk(binary, collectorPath) {
  const child = spawn(binary, [collectorPath], { stdio: ['pipe', 'pipe', 'inherit'] })
  const lines = createInterface({ input: child.stdout })
  const waiting = []
  lines.on('line', (line) => {
    const next = waiting.shift()
    if (!next) return
    try {
      next(JSON.parse(line))
    } catch {
      next({ ok: false, error: `not JSON: ${line}` })
    }
  })
  const ask = (line) =>
    new Promise((done) => {
      waiting.push(done)
      child.stdin.write(`${line}\n`)
    })
  const evaluate = async (fn, arg) => {
    const source = typeof fn === 'string' ? `return (${fn})` : `return await (${fn.toString()})(${JSON.stringify(arg ?? null)})`
    /* As a JSON string: one line, its own newlines kept (code without semicolons needs them). */
    const said = await ask(`eval ${JSON.stringify(source)}`)
    if (!said.ok) throw new Error(`WKWebView: ${said.error}`)
    return JSON.parse(said.value ?? 'null')
  }
  const page = {
    goto: async (url) => ask(`load ${url}`),
    reload: async () => ask('reload'),
    evaluate,
    async waitForFunction(fn, arg, { timeout = 30_000, polling = 100 } = {}) {
      const until = Date.now() + timeout
      while (Date.now() < until) {
        if (await evaluate(fn, arg).catch(() => false)) return true
        await new Promise((done) => setTimeout(done, polling))
      }
      throw new Error('timed out')
    },
  }
  return {
    pid: child.pid,
    browser: { close: async () => void (child.stdin.end(), child.kill('SIGTERM')) },
    page,
    requests: [],
    errors: [],
  }
}
