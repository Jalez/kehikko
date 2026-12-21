import { QUIET_ENV } from '../base/quietEnv.ts'

export interface Ran {
  code: number | null
  out: string
  err: string
  /** The program is not installed (spawn failed). */
  missing?: boolean
  timedOut?: boolean
  /** With `timedOut`: how long it was given, when the caller chose that (`server/trackers/pace.ts`). */
  waitedMs?: number
  /** Not run: held back by Kehikot's budget for the person's GitHub account (`githubAccount.ts`); `err` says why. */
  held?: boolean
}

/** Runs one program by argv. Injectable so tests never reach the real `gh`. */
export type Runner = (argv: string[], options?: { stdin?: string; timeout?: number; cwd?: string }) => Promise<Ran>

export const TIMEOUT_MS = 15_000
export const TITLE_MAX = 200
export const BODY_MAX = 20_000
export const LIST_LIMIT = 50
export const CACHE_MS = 60_000

/** gh must not ask anything either: a server has no terminal to answer from. */
const GH_ENV = { ...QUIET_ENV, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' }

export const spawnRunner: Runner = async (argv, { stdin, timeout = TIMEOUT_MS, cwd } = {}) => {
  let child
  try {
    child = Bun.spawn(argv, {
      ...(cwd ? { cwd } : {}),
      env: GH_ENV,
      stdout: 'pipe',
      stderr: 'pipe',
      stdin: stdin === undefined ? 'ignore' : new TextEncoder().encode(stdin),
    })
  } catch {
    return { code: null, out: '', err: '', missing: true }
  }
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    child.kill()
  }, timeout)
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ])
  clearTimeout(timer)
  return { code, out: out.trim(), err: err.trim(), timedOut }
}

/** What `spawnBytes` read: stdout as bytes, or that there was more than it would take. */
export interface RanBytes {
  code: number | null
  bytes: Uint8Array
  err: string
  missing?: boolean
  timedOut?: boolean
  /** stdout went past the limit; the program was stopped and `bytes` is empty. */
  tooBig?: boolean
}

/**
 * Runs one program by argv and keeps its stdout as BYTES, at most `limit` of them: for a CLI that
 * answers a file (`glab api` on an upload). Same environment and no-shell rule as `spawnRunner`.
 */
export async function spawnBytes(argv: string[], limit: number, timeout = TIMEOUT_MS): Promise<RanBytes> {
  let child
  try {
    child = Bun.spawn(argv, { env: GH_ENV, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' })
  } catch {
    return { code: null, bytes: new Uint8Array(), err: '', missing: true }
  }
  let timedOut = false
  let tooBig = false
  const timer = setTimeout(() => {
    timedOut = true
    child.kill()
  }, timeout)
  const read = async (): Promise<Uint8Array> => {
    const chunks: Uint8Array[] = []
    let total = 0
    const reader = (child.stdout as ReadableStream<Uint8Array>).getReader()
    for (;;) {
      const { done, value: chunk } = await reader.read()
      if (done) break
      total += chunk.byteLength
      if (total > limit) {
        tooBig = true
        child.kill()
        await reader.cancel().catch(() => {})
        return new Uint8Array()
      }
      chunks.push(chunk)
    }
    const out = new Uint8Array(total)
    let at = 0
    for (const c of chunks) {
      out.set(c, at)
      at += c.byteLength
    }
    return out
  }
  const [bytes, err, code] = await Promise.all([read(), new Response(child.stderr).text(), child.exited])
  clearTimeout(timer)
  return { code, bytes, err: err.trim(), timedOut, tooBig }
}
