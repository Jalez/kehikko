import { LIMITS } from 'kehikot-module-protocol'

import { answererSaid, type Answerer } from './whoAnswers.ts'

/**
 * What the retired modules' ONE Inbox item says after its Uninstall was refused (Jalez/kehikko#693).
 *
 * The press used to write one line about the refusal and raise the same question again at once, so what
 * the person saw was the question coming back as if nothing had happened. Now the refusal takes the
 * question's place, in the same item where the person pressed: what was not uninstalled and why, the
 * process named when it is one Kehikot did not start (`whoAnswers.ts`), and the presses that are left —
 *
 *  - **Stop it** (`Stop <name>` when several were refused): offered only for a process that runs from the
 *    module's registered folder. It is confirmed first, by the item asking again with the pid, and only
 *    that pid is stopped, after it is checked again (`stopAnswerer`). Then the module is uninstalled.
 *  - **Try again**: the same Uninstall, now.
 *  - **Not now**: as the question's.
 *
 * The question comes back only when the cause is gone (`retiredOffer.offer`) or on Try again. Pure words;
 * the state and the item are `retired.ts`'s.
 */

/** One refusal of the last press. */
export interface Failed {
  id: string
  name: string
  why: string
  answerer?: Answerer
}

/** "A, B and C". */
export function listed(names: readonly string[]): string {
  if (names.length <= 1) return names.join('')
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

export interface Asked {
  label: string
  text: string
  yes: string
  no: string
}

/** The refusal's words and presses: a Stop for each process in its module's folder, Try again, Not now. */
export function failedWords(failed: readonly Failed[]): Asked & { stops: { choice: string; failed: Failed }[] } {
  const one = failed.length === 1
  const stops = failed
    .filter((f) => f.answerer?.inDir)
    .slice(0, LIMITS.MESSAGE_CHOICES - 2)
    .map((f) => ({ choice: (one ? 'Stop it' : `Stop ${f.name}`).slice(0, LIMITS.MESSAGE_CHOICE), failed: f }))
  const why = failed.map((f) => (f.why.startsWith(f.name) ? f.why : `${f.name}: ${f.why}`)).join(' ')
  const offered = stops.length ? ` ${one ? 'Stop it' : 'Stop'} asks you to confirm, then stops only that process and uninstalls.` : ''
  return { label: `${listed(failed.map((f) => f.name))} ${one ? 'was' : 'were'} not uninstalled`, text: `${why}${offered}`, yes: 'Try again', no: 'Not now', stops }
}

/** The confirmation of a Stop: the process, by pid, and what happens. */
export function confirmWords(one: Failed & { answerer: Answerer }): Asked {
  const who = one.answerer
  return {
    label: `Stop process ${who.pid}?`,
    text:
      `Stop ${answererSaid(who)}? It answers as ${one.name} on port ${who.port}, and whatever it is doing ends. `
      + `Kehikot checks again that it is still that process, in ${one.name}’s folder, stops only it, and then uninstalls ${one.name}.`,
    yes: `Stop process ${who.pid}`,
    no: 'Cancel',
  }
}
