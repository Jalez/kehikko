/*
 * The refusals the lifecycle model (`model.ts`) knows, each with its way out. The binding test
 * (`test/lifecycle-model.test.ts`) reads the guards and fails on a refusing sentence with no entry here.
 */
import type { PersonAct, Press } from './model.ts'

/**
 * Every refusal the restart, stop, update and identity guards can answer, with the way out of it.
 *
 * `match` is a fragment of the sentence as written in `file` (no `${…}` in it). The binding test
 * (`test/lifecycle-model.test.ts`) reads each of those files and fails on a refusal sentence no
 * entry matches — so a new refusal cannot be merged without saying here what gets a person out.
 *
 * `out` is what the sentence tells the person to do: a press the page offers beside it, an act of
 * their own outside Kehikot (the model's `PersonAct`), `wait` for something already in hand,
 * `none` for a refusal that cannot be reached from the page (a malformed request, an agent's call), or
 * `other-surface` for one only a surface this model does not walk reaches (Kehikko development's move).
 */
export interface Refusal {
  key: string
  file: string
  match: string
  out: { press: Press[] } | { person: PersonAct } | 'wait' | 'none' | 'other-surface'
}

export const REFUSALS: readonly Refusal[] = [
  /* anyway.ts */
  { key: 'kept', file: 'server/modules/anyway.ts', match: 'is set to stay running, so Kehikot did not stop it', out: { press: ['row:anyway'] } },
  { key: 'anyway-unshown', file: 'server/modules/anyway.ts', match: 'Kehikot only stops a program it can confirm is', out: { person: 'stop-own-copy' } },
  { key: 'anyway-changed-pid', file: 'server/modules/anyway.ts', match: 'Something else restarted it in between, and nothing was stopped.', out: { press: ['row:anyway'] } },
  { key: 'anyway-not-keep', file: 'server/modules/anyway.ts', match: 'registration does not say to keep it, so there is nothing to override here', out: { press: ['row:retry'] } },
  { key: 'anyway-busy', file: 'server/modules/anyway.ts', match: 'is already being restarted or updated. Nothing more was done.', out: 'wait' },
  { key: 'anyway-not-running', file: 'server/modules/anyway.ts', match: 'is not running now, so there is nothing to stop. Try again starts it.', out: { press: ['row:retry'] } },
  { key: 'anyway-no-arm', file: 'server/modules/anyway.ts', match: 'this press has no first press behind it', out: { press: ['row:anyway'] } },
  { key: 'anyway-malformed', file: 'server/modules/anyway.ts', match: 'A restart names one module and one of arm or confirm', out: 'none' },
  { key: 'anyway-no-port', file: 'server/modules/anyway.ts', match: 'it has no port set, so there is nothing to find it by.', out: 'none' },
  { key: 'anyway-unasked', file: 'server/modules/anyway.ts', match: 'this host could not ask which program is listening on port', out: 'wait' },
  { key: 'anyway-nothing-listening', file: 'server/modules/anyway.ts', match: 'nothing is listening on port', out: { press: ['row:retry'] } },
  { key: 'anyway-no-manifest', file: 'server/modules/anyway.ts', match: 'with a manifest.', out: { press: ['row:retry'] } },
  { key: 'anyway-answers-as-other', file: 'server/modules/anyway.ts', match: ', not as', out: { press: ['row:retry'] } },
  { key: 'anyway-changed-while-asking', file: 'server/modules/anyway.ts', match: 'changed while this host was asking what it is.', out: { press: ['row:anyway'] } },
  { key: 'no-registration', file: 'server/modules/anyway.ts', match: 'There is no registration for that module.', out: 'none' },
  /* restartModule.ts */
  { key: 'started-outside', file: 'server/modules/restartModule.ts', match: 'Started outside Kehikot: restart it where it runs', out: { person: 'stop-own-copy' } },
  { key: 'restart-busy', file: 'server/modules/restartModule.ts', match: 'is already being started, restarted or updated. Nothing more was done.', out: 'wait' },
  { key: 'restart-claimed', file: 'server/modules/restartModule.ts', match: 'is already restarting. Nothing more was done.', out: 'wait' },
  { key: 'restart-timed-out', file: 'server/modules/restartModule.ts', match: 'was started again and has not answered after', out: { press: ['notice:restart'] } },
  { key: 'restart-malformed', file: 'server/modules/restartModule.ts', match: 'A restart names one module.', out: 'none' },
  { key: 'no-registration', file: 'server/modules/restartModule.ts', match: 'There is no registration for that module.', out: 'none' },
  /* stopModule.ts */
  { key: 'stop-started-outside', file: 'server/modules/stopModule.ts', match: 'Started outside Kehikot: stop it where it runs', out: { person: 'stop-own-copy' } },
  { key: 'stop-kept', file: 'server/modules/stopModule.ts', match: 'Its registration says to keep it running, so Kehikot does not stop it. Use Restart anyway', out: { press: ['row:anyway'] } },
  { key: 'stop-busy', file: 'server/modules/stopModule.ts', match: 'is being started, restarted or updated. Nothing was stopped.', out: 'wait' },
  { key: 'stop-claimed', file: 'server/modules/stopModule.ts', match: 'is already being stopped. Nothing more was done.', out: 'wait' },
  { key: 'stop-malformed', file: 'server/modules/stopModule.ts', match: 'A stop names one module.', out: 'none' },
  { key: 'no-registration', file: 'server/modules/stopModule.ts', match: 'There is no registration for that module.', out: 'none' },
  /* takeover.ts: the identity check, and a takeover refused */
  { key: 'takeover-refused', file: 'server/modules/takeover.ts', match: 'and this host did not start it, so it will not stop it', out: { person: 'stop-own-copy' } },
  { key: 'unproven-no-port', file: 'server/modules/takeover.ts', match: 'its registration names no port, so there is nothing to find it by.', out: 'none' },
  { key: 'unproven-unasked', file: 'server/modules/takeover.ts', match: 'this host could not ask which program is listening on port', out: 'wait' },
  { key: 'unproven-elsewhere', file: 'server/modules/takeover.ts', match: 'is not running from', out: { person: 'stop-own-copy' } },
  { key: 'unproven-group', file: 'server/modules/takeover.ts', match: 'shares a process group', out: { person: 'stop-own-copy' } },
  { key: 'unproven-taken', file: 'server/modules/takeover.ts', match: 'took port', out: { press: ['notice:start'] } },
  /* portTaken.ts */
  { key: 'no-free-port', file: 'server/modules/portTaken.ts', match: 'found no free port to move', out: { person: 'stop-stranger' } },
  { key: 'no-other-port', file: 'server/modules/portTaken.ts', match: 'found no other port to move', out: { person: 'stop-stranger' } },
  { key: 'repoint-not-json', file: 'server/modules/portTaken.ts', match: 'is not JSON, so this host will not rewrite it', out: 'none' },
  { key: 'repoint-unreadable', file: 'server/modules/portTaken.ts', match: 'could not be read (', out: 'none' },
  /* restarts.ts: haltForRestart */
  { key: 'halt-hung', file: 'server/supervisor/restarts.ts', match: 'was told to stop and its process has not ended, so it was not started again', out: { press: ['notice:start'] } },
  { key: 'plain-foreign', file: 'server/supervisor/restarts.ts', match: 'Another program answers at', out: { press: ['notice:start'] } },
  { key: 'move-no-port', file: 'server/supervisor/restarts.ts', match: "has no port set, so it can't be moved.", out: 'none' },
  { key: 'start-no-answer', file: 'server/supervisor/restarts.ts', match: 'was started and stopped again without answering. All of what it printed is in', out: { press: ['notice:start'] } },
  { key: 'dev-unregistered', file: 'server/supervisor/restarts.ts', match: 'is not registered on this computer any more.', out: 'other-surface' },
  { key: 'dev-kept', file: 'server/supervisor/restarts.ts', match: 'is set to keep running, so it still runs from', out: 'other-surface' },
  { key: 'dev-not-stopped', file: 'server/supervisor/restarts.ts', match: 'could not be stopped to move it:', out: 'other-surface' },
  { key: 'dev-put-back', file: 'server/supervisor/restarts.ts', match: 'so it was put back on', out: 'other-surface' },
]

/** Which refusal a sentence is, by the first entry whose fragment it holds. */
export function refusalKey(why: string): string {
  const flat = why.replace(/\s+/g, ' ')
  return REFUSALS.find((one) => flat.includes(one.match))?.key ?? `unregistered: ${why.slice(0, 80)}`
}
