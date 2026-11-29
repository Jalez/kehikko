/**
 * Preloaded into the host `test/module-update-host.test.ts` runs (`bun --preload`): the clock that
 * host reads is ahead of the real one by the milliseconds in the file `TEST_CLOCK_FILE` names. A
 * grace period or a wait that is minutes long is over when the file says so; nothing else differs.
 */
import { readFileSync } from 'node:fs'

const file = process.env.TEST_CLOCK_FILE
if (!file) throw new Error('TEST_CLOCK_FILE names the file the offset is read from')
const real = Date.now
Date.now = () => {
  try {
    return real() + (Number(readFileSync(file, 'utf8')) || 0)
  } catch {
    return real()
  }
}
