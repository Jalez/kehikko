/*
 * The lifecycle model's findings, grouped into classes: what `test/lifecycle-model.test.ts` fails
 * on, said once per class with how many states show it and one example state.
 *
 *     bun dev/lifecycle-findings.ts
 */
import { check, explore, type Finding } from '../test/lifecycle/model.ts'
import { refusalKey } from '../test/lifecycle/refusals.ts'

const shape = (state: string) => {
  const keep = /keep=true/.test(state) ? 'kept' : 'not-kept'
  const proc = /proc=(\S+)/.exec(state)?.[1] ?? 'none'
  const extra = ['stranger', 'asleep', 'stopped', 'crashed', 'row=failed/kept', 'row=failed', 'build=true'].filter((one) => state.includes(` ${one}`) || state.includes(one))
  return `${keep} proc=${proc.replace(/\/old/, '/old')} ${extra.join(' ')}`.trim()
}

const states = await explore()
const findings = await check(states)
const classes = new Map<string, { count: number; example: string; why?: string }>()
for (const one of findings as Finding[]) {
  const what =
    one.rule === 'refused' ? `refused  ${one.press}: ${refusalKey(one.why)}` : one.rule === 'dead-end' ? `dead-end ${one.press}` : one.rule === 'no-action' ? 'no-action' : one.rule
  const key = `${what} | ${shape(one.state)}`
  const held = classes.get(key)
  if (held) held.count += 1
  else classes.set(key, { count: 1, example: one.state, ...(one.rule === 'refused' ? { why: one.why } : {}) })
}
console.log(`${states.size} states reached; ${findings.length} findings in ${classes.size} classes\n`)
for (const [key, { count, example, why }] of [...classes].sort()) console.log(`${String(count).padStart(4)}  ${key}\n        e.g. ${example}${why ? `\n        says: ${why.slice(0, 200)}` : ''}`)
