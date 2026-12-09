/**
 * Typing into a module's terminal while the host's main thread is blocked for 2 s, with the relay on
 * the main thread (as before) and on its own thread (as now). Prints the echo times of the
 * keystrokes sent during the block. See `test/fixtures/relay/harness.ts`.
 *
 *   bun dev/bench-relay.ts [blockMs] [rounds]
 */
import { quantile, typingWhileBlocked } from '../test/fixtures/relay/harness.ts'

const blockMs = Number(process.argv[2] ?? 2_000)
const rounds = Number(process.argv[3] ?? 3)

const said = (ms: number) => (Number.isFinite(ms) ? `${ms.toFixed(1)} ms` : 'never')

for (const mode of ['main', 'thread'] as const) {
  const during: number[] = []
  const all: number[] = []
  for (let round = 0; round < rounds; round++) {
    const typed = await typingWhileBlocked(mode, { blockMs })
    during.push(...typed.during)
    all.push(...typed.all)
  }
  console.log(
    `${mode === 'main' ? 'relay on the main thread (before)' : 'relay on its own thread (after) '}: ${during.length} keystrokes during a ${blockMs} ms block — echo p50 ${said(quantile(during, 0.5))}, p99 ${said(quantile(during, 0.99))}, max ${said(Math.max(...during))}; all ${all.length} keystrokes p99 ${said(quantile(all, 0.99))}`,
  )
}
