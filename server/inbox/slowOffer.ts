import type { ActivityItem } from 'kehikot-module-protocol'

import type { HOST_LISTS } from '../../src/shared/hostIds.ts'
import { RECORD_MS, type PerfState } from '../base/perfRecorder.ts'
import { SLOW, SlowWatch, type Slowness } from '../base/slowWatch.ts'
import type { Inbox } from './inbox.ts'

/**
 * "Kehikot has been slow": the host's own Inbox line that offers to record performance (`perfRecorder.ts`) when it
 * sees itself struggling (`slowWatch.ts`), so a person on any computer knows when a recording is worth making.
 *
 *  - ONE line per project with a screen, at most once a day (the line's id is the day), never while a recording runs.
 *  - Record performance (2 min) starts the same recording as Settings › About › Diagnostics. The line then says it is
 *    recording, and when it is saved, the folder, with Copy summary (onto this computer's clipboard), Show folder and
 *    Done. Not now and Done close the line. Nothing is recorded without that press …
 *  - … unless the person turned on "Record automatically when slow" (Diagnostics, off by default, `perfAuto.ts`):
 *    then the recording starts by itself, at most once a day, and the line says so with the same buttons.
 *
 * The Inbox's answers are the page's (`PAGE_ONLY`); no tool presses this line.
 */

export const SLOW_INBOX_MODULE: (typeof HOST_LISTS)[number] = 'kehikko.performance'

export const SLOW_SAYS = {
  offer: (minutes: number, project: string) => `Kehikot has been slow for ${minutes} minutes on ${project}.`,
  question: 'Record performance (2 min)?',
  why: {
    busy: `It used over ${Math.round(SLOW.share * 100)}% of a core for ${SLOW.windowMs / 60_000} minutes.`,
    freezing: `It froze for over ${SLOW.stallMs / 1000} s ${SLOW.stalls} times or more in ${SLOW.windowMs / 60_000} minutes.`,
  },
  detail:
    'A recording notes for two minutes which of Kehikot’s own functions use the time while you work as usual, and saves it in the logs folder. It records no file contents, issue titles, message text or names of spaces.',
  recording: 'Recording performance (2 min)… Keep working as usual.',
  recordingAuto: (minutes: number, project: string) =>
    `Kehikot has been slow for ${minutes} minutes on ${project}, so it is recording performance (2 min), as you set in Settings › About.`,
  saved: (dir: string) => `Saved: ${dir}`,
  savedDetail: 'Copy summary puts the summary on the clipboard, to paste into a bug report. Show folder shows the files.',
  failed: (why: string) => `The performance recording was not saved: ${why}`,
  copied: 'Copied the summary to the clipboard.',
  notCopied: 'The summary could not be put on the clipboard here. Settings › About › Diagnostics has Copy summary.',
  shown: '',
  notShown: (dir: string) => `The folder could not be shown. It is ${dir}.`,
  choices: { record: 'Record performance (2 min)', later: 'Not now', copy: 'Copy summary', show: 'Show folder', done: 'Done' },
} as const

/** The line's id: one a day. */
export const slowId = (at: Date): string =>
  `slow:${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`

type Phase =
  | { phase: 'offered'; minutes: number; why: Slowness['why'] }
  | { phase: 'recording'; minutes: number; auto: boolean }
  | { phase: 'saved'; dir: string; summary: string }
  | { phase: 'failed'; why: string }
  | { phase: 'closed' }

export interface SlowRecorder {
  state(): PerfState
  start(ms: number, by: string): Promise<{ ok: true; state: PerfState } | { ok: false; why: string; state: PerfState }>
  finished(): Promise<PerfState>
}

export interface SlowOfferDeps {
  inbox: Pick<Inbox, 'report'>
  /** The projects a page has on screen now. */
  open(): { id: number; name: string }[]
  recorder: SlowRecorder
  /** "Record automatically when slow" (`perfAuto.ts`). */
  auto(): boolean
  /** Put text on this computer's clipboard. */
  copy(text: string): boolean
  /** Show a folder in the system's file browser. */
  reveal(dir: string): boolean
  changed(project: number, rev: number): void
  /** Who the host speaks as in the Inbox. */
  by: string
  watch?: SlowWatch
  now?: () => Date
  log?: (line: string) => void
}

/** A project's line as the Inbox shows it, or null once it is closed. */
function itemOf({ id, name, at }: { id: string; name: string; at: Phase }): ActivityItem | null {
  const base = { id, priority: 'low' as const }
  const to = { module: SLOW_INBOX_MODULE, session: id }
  const C = SLOW_SAYS.choices
  switch (at.phase) {
    case 'offered':
      return { ...base, state: 'attention', label: SLOW_SAYS.offer(at.minutes, name), detail: `${SLOW_SAYS.why[at.why]} ${SLOW_SAYS.detail}`, question: { text: SLOW_SAYS.question, choices: [C.record, C.later], to } } as ActivityItem
    case 'recording':
      return { ...base, state: 'working', label: at.auto ? SLOW_SAYS.recordingAuto(at.minutes, name) : SLOW_SAYS.recording, detail: SLOW_SAYS.detail } as ActivityItem
    case 'saved':
      return { ...base, state: 'attention', label: SLOW_SAYS.saved(at.dir), detail: SLOW_SAYS.savedDetail, question: { text: SLOW_SAYS.saved(at.dir), choices: [C.copy, C.show, C.done], to } } as ActivityItem
    case 'failed':
      return { ...base, state: 'attention', label: SLOW_SAYS.failed(at.why) } as ActivityItem
    default:
      return null
  }
}

/** Copy summary and Show folder, on a saved line. */
function onSaved(deps: Pick<SlowOfferDeps, 'copy' | 'reveal'>, at: Extract<Phase, { phase: 'saved' }>, text: string): { ok: true; said: string } | { ok: false; why: string } {
  if (text === SLOW_SAYS.choices.copy) return deps.copy(at.summary) ? { ok: true, said: SLOW_SAYS.copied } : { ok: false, why: SLOW_SAYS.notCopied }
  if (text === SLOW_SAYS.choices.show) return deps.reveal(at.dir) ? { ok: true, said: SLOW_SAYS.shown } : { ok: false, why: SLOW_SAYS.notShown(at.dir) }
  return { ok: false, why: 'That press is not one this line has now.' }
}

export function slowOfferDesk(deps: SlowOfferDeps) {
  const watch = deps.watch ?? new SlowWatch()
  const now = deps.now ?? (() => new Date())
  /** Each project's line today: its id and where it stands. */
  const lines = new Map<number, { id: string; name: string; at: Phase }>()
  let autoDay: string | null = null

  function say(project: number): void {
    const line = lines.get(project)
    if (!line) return
    const item = itemOf(line)
    const out = deps.inbox.report(project, SLOW_INBOX_MODULE, deps.by, item ? [item] : [], { origin: 'host' })
    deps.changed(project, out.rev)
  }

  function settle(state: PerfState): void {
    for (const [project, line] of lines) {
      if (line.at.phase !== 'recording') continue
      line.at = state.state === 'saved' ? { phase: 'saved', dir: state.dir, summary: state.summary } : { phase: 'failed', why: state.state === 'failed' ? state.why : 'it stopped before it was saved.' }
      say(project)
    }
  }

  /** Start the recording the lines in `recording` wait for; their lines follow it to the end. */
  async function record(by: string): Promise<{ ok: true } | { ok: false; why: string }> {
    const started = await deps.recorder.start(RECORD_MS, by)
    if (!started.ok && started.state.state !== 'recording' && started.state.state !== 'saving') return { ok: false, why: started.why }
    void deps.recorder.finished().then(settle)
    return { ok: true }
  }

  /** One look, every `SLOW.sampleMs`: a CPU reading, and the line where the host is slow. */
  function tick(): void {
    watch.sample()
    const slow = watch.slow()
    if (!slow) return
    const busy = deps.recorder.state().state
    if (busy === 'recording' || busy === 'saving') return
    const today = slowId(now())
    const fresh = deps.open().filter((one) => lines.get(one.id)?.id !== today)
    if (!fresh.length) return
    const auto = deps.auto() && autoDay !== today
    for (const one of fresh) {
      lines.set(one.id, { id: today, name: one.name, at: auto ? { phase: 'recording', minutes: slow.minutes, auto: true } : { phase: 'offered', minutes: slow.minutes, why: slow.why } })
      say(one.id)
    }
    deps.log?.(`[perf] slow for ${slow.minutes} min (${slow.why}): ${auto ? 'recording, as the person set' : 'offered a recording'} on ${fresh.length} project(s)`)
    if (auto) {
      autoDay = today
      void record('Kehikot, because it was slow').then((done) => {
        if (!done.ok) settle({ state: 'failed', why: done.why })
      })
    }
  }

  /** The person's press on the line. */
  async function answer(project: number, id: string, text: string): Promise<{ ok: true; said: string } | { ok: false; why: string }> {
    const line = lines.get(project)
    if (!line || line.id !== id) return { ok: false, why: 'That line is not one Kehikot keeps any more.' }
    const C = SLOW_SAYS.choices
    if (text === C.later || text === C.done) {
      line.at = { phase: 'closed' }
      say(project)
      return { ok: true, said: '' }
    }
    if (line.at.phase === 'offered' && text === C.record) {
      line.at = { phase: 'recording', minutes: line.at.minutes, auto: false }
      say(project)
      const done = await record('the person, from the Inbox')
      if (!done.ok) {
        line.at = { phase: 'failed', why: done.why }
        say(project)
        return { ok: false, why: done.why }
      }
      return { ok: true, said: '' }
    }
    if (line.at.phase === 'saved') return onSaved(deps, line.at, text)
    return { ok: false, why: 'That press is not one this line has now.' }
  }

  return { tick, answer, stall: (ms: number) => watch.stall(ms) }
}
