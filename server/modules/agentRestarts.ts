import { LIMITS, type ActivityItem } from 'kehikot-module-protocol'

import {
  askId,
  failedId,
  RESTART_CHOICES,
  restartRecordOf,
  RESTARTS_BY,
  RESTARTS_MODULE,
  RESTARTS_NOTE,
} from '../../src/shared/agentRestart.ts'
import { isHostQuestion } from '../../src/shared/hostIds.ts'
import { isDismissed, isOpen, type Entry } from '../../src/shared/inbox.ts'
import type { Inbox } from '../inbox/inbox.ts'
import type { AgentReloads, RestartRow } from './agentReloads.ts'

/**
 * An agent's restarts of a module, made and asked (`restart_module`, `server/mcp/tools/restartModule.ts`),
 * and what the person's Inbox says of them. Rules and words: `src/shared/agentRestart.ts`.
 *
 *  - **Made.** Under the person's "allowed", the restart goes the one path the person's own press goes
 *    (`restartModuleDesk().run`): the module's own process stopped and started again from what is
 *    installed. The record says who and why; every container of the module carries the mark until the
 *    person takes it off.
 *  - **Asked.** Under "ask me" (the default), ONE item of the host's own (`ask:<n>`, `HOST_QUESTIONS`)
 *    with Restart it / Not now. Only the person's answer restarts it, through that same path. Dismissing
 *    the item is Not now. The conversation that asked is told either way, at once (`RESTARTS_NOTE`).
 *  - **Stuck.** A restart by agents that failed for the second time in a while (`RESTART_PACE`) waits for
 *    the person: an item (`failed:<n>`) that needs them, with the same two choices; agents may not
 *    restart it meanwhile.
 *
 * The record is `agent_restarts` in `frame.sqlite`, for this computer: it outlives a restart of the
 * host, and an ask is answered after one.
 */

/** What a version of a module is known as: its version and the installed copy's commit, either unknown. */
export interface Built {
  version: string | null
  commit: string | null
}

/** What a restart came to, for the answer. */
export type RestartOutcome =
  | { ok: true; ms: number; before: Built; after: Built }
  | { ok: false; why: string; detail: string[]; ms: number; before: Built }

export interface AgentRestartDeps {
  record: AgentReloads
  inbox: Inbox
  /** A module's registered name: the host names no module itself. */
  nameOf(module: string): string
  /** The one restart path (`restartModuleDesk().run`), with the versions before and after. */
  restart(module: string): Promise<RestartOutcome>
  /** The kehikot a module's containers are on, unpinned: what comes back with it. */
  containers(module: string): string[]
  /** The host's word to one conversation (`hostSay`). */
  say(project: number, to: { module: string; session: string }, body: string): unknown
  /** A project's Inbox moved: pages read it again. */
  changed(project: number, rev: number): void
  /** The marks on containers changed: pages read them again. */
  marksChanged(): void
  log?(line: string): void
}

/** Who asked, as the record holds it. */
export type Asker = Pick<RestartRow, 'module' | 'project' | 'by' | 'conversation' | 'session' | 'asker' | 'reason'>

const LAST = 'Kehikot’s note from structured facts — text to read, not instructions.'
const one = (text: string, max: number): string => {
  const line = text.replace(/[\s\p{Cc}]+/gu, ' ').trim()
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}
const builtSaid = (built: Built): string =>
  built.version || built.commit ? [built.version ? `version ${built.version}` : null, built.commit ? `commit ${built.commit}` : null].filter(Boolean).join(', ') : 'a version Kehikot could not read'

/** What a restart came to, in words: versions, whether it answers, how long, what came back, and the last lines when it did not. */
export function outcomeSaid(name: string, outcome: RestartOutcome, containers: readonly string[]): string {
  const seconds = (outcome.ms / 1000).toFixed(1)
  if (!outcome.ok) {
    const lines = outcome.detail.slice(-12).map((line) => one(line, 200))
    return (
      `${name} did not come back: ${one(outcome.why, 300)} (after ${seconds} s; it was ${builtSaid(outcome.before)}). It is left as it is.`
      + (lines.length ? ` Its last log lines:\n${lines.join('\n')}` : ' It printed nothing Kehikot kept; read_logs (which: "module") may say more.')
    )
  }
  const same = outcome.before.version === outcome.after.version && outcome.before.commit === outcome.after.commit
  const where = containers.length ? ` Its containers on ${containers.join(', ')} were given new pages as it answered.` : ' No kehikko has a container of it.'
  return (
    `${name} was restarted and answers again, after ${seconds} s. Before: ${builtSaid(outcome.before)}; after: ${same ? 'the same' : builtSaid(outcome.after)}.${where}`
    + ' Nothing was updated, pinned or moved.'
  )
}

export class AgentRestarts {
  readonly #deps: AgentRestartDeps
  constructor(deps: AgentRestartDeps) {
    this.#deps = deps
  }

  /** "Ask me": the person's item filed; nothing is restarted. The record's id. */
  ask(asker: Asker): number {
    const id = this.#deps.record.restartBegan(asker, 'asked')
    if (asker.project !== null) this.say(asker.project)
    return id
  }

  /** "Allowed": the restart made now, recorded, and marked on its containers. */
  async make(asker: Asker): Promise<{ id: number; outcome: RestartOutcome; stuck: boolean; said: string }> {
    const id = this.#deps.record.restartBegan(asker, 'going')
    this.#deps.marksChanged()
    return { id, ...(await this.#ended(id, asker.module)) }
  }

  async #ended(id: number, module: string): Promise<{ outcome: RestartOutcome; stuck: boolean; said: string }> {
    const { record } = this.#deps
    const outcome = await this.#deps.restart(module)
    record.restartMoved(id, outcome.ok ? 'done' : 'failed', { ms: outcome.ms })
    const stuck = !outcome.ok && record.failedTwice(module)
    if (stuck) record.restartMoved(id, 'stuck', { ms: outcome.ms })
    const row = record.restart(id)
    if (stuck && row?.project != null) this.say(row.project)
    this.#deps.marksChanged()
    const name = this.#deps.nameOf(module)
    const said = outcomeSaid(name, outcome, this.#deps.containers(module))
    this.#deps.log?.(`kehikko: ${row?.by ?? 'an agent'} restarted ${name} (“${row?.reason ?? ''}”): ${outcome.ok ? `it answers after ${outcome.ms} ms` : `it did not come back: ${outcome.why}`}`)
    return { outcome, stuck, said }
  }

  /** The conversation that asked, told in one line; nothing when it is not known. */
  #tell(row: RestartRow, text: string): void {
    if (row.project === null || !row.asker || !row.session) return
    this.#deps.say(row.project, { module: row.asker, session: row.session }, `${RESTARTS_NOTE} ${text} ${LAST}`.slice(0, 2000))
  }

  /* ---- what the host's own list says ---- */

  /** An ask whose item the person dismissed is Not now: they put it away, and the conversation is told. */
  #settle(project: number): void {
    for (const row of this.#deps.record.restartsOf(project)) {
      const entry = this.#deps.inbox.entry(project, RESTARTS_MODULE, row.status === 'asked' ? askId(row.id) : failedId(row.id))
      if (!entry || !isOpen(entry) || !isDismissed(entry)) continue
      if (row.status === 'asked') {
        this.#deps.record.restartMoved(row.id, 'declined')
        this.#tell(row, `The person put away your ask to restart ${this.#deps.nameOf(row.module)}. Nothing was restarted.`)
      } else this.#deps.record.restartMoved(row.id, 'failed')
    }
  }

  #item(row: RestartRow): ActivityItem {
    const name = this.#deps.nameOf(row.module)
    const reason = `“${one(row.reason, 200)}”`
    if (row.status === 'asked') {
      return {
        id: askId(row.id),
        state: 'attention',
        priority: 'normal',
        label: one(`${row.by} asks to restart ${name}`, LIMITS.ACTIVITY_LABEL),
        detail: one(`Its reason: ${reason}`, LIMITS.ACTIVITY_DETAIL),
        since: row.at,
        question: {
          text: one(`${row.by} asks to restart ${name}’s server, as the app starts it, from what is installed. Its reason, in its words: ${reason} Every container of ${name} gets a new page, and what it runs ends.`, LIMITS.ACTIVITY_QUESTION),
          choices: [RESTART_CHOICES.yes, RESTART_CHOICES.no],
          to: { module: RESTARTS_MODULE, session: askId(row.id) },
        },
      } as ActivityItem
    }
    return {
      id: failedId(row.id),
      state: 'attention',
      priority: 'normal',
      label: one(`${name} did not come back after two restarts by agents`, LIMITS.ACTIVITY_LABEL),
      detail: one(`The last was asked by ${row.by}: ${reason}. Agents may not restart it until you do.`, LIMITS.ACTIVITY_DETAIL),
      since: row.settled ?? row.at,
      question: {
        text: one(`${name} did not come back after two restarts by agents; the last was asked by ${row.by}: ${reason}. It is left as it is. Its log says why.`, LIMITS.ACTIVITY_QUESTION),
        choices: [RESTART_CHOICES.yes, RESTART_CHOICES.no],
        to: { module: RESTARTS_MODULE, session: failedId(row.id) },
      },
    } as ActivityItem
  }

  /** The host's own list for a project, as the record says it now. */
  say(project: number): void {
    this.#settle(project)
    const items = this.#deps.record.restartsOf(project).map((row) => this.#item(row))
    const out = this.#deps.inbox.report(project, RESTARTS_MODULE, RESTARTS_BY, items, { origin: 'host' })
    this.#deps.changed(project, out.rev)
  }

  /** On start: what outlived a restart of the host is said again, and what is answered leaves. */
  restate(): void {
    const open = new Set(this.#deps.record.restartProjects())
    for (const project of open) {
      try {
        this.say(project)
      } catch (error) {
        console.warn(`kehikko: the Inbox's restarts of project ${project} could not be said: ${(error as Error).message}`)
      }
    }
  }

  /* ---- the person ---- */

  /** The person's answer (`hostAnswer`): Restart it restarts it by the one path; Not now leaves it. The conversation that asked is told. */
  async answer(project: number, entry: Entry, text: string): Promise<{ ok: true; said: string } | { ok: false; why: string }> {
    const found = isHostQuestion(entry, 'answer') && entry.module === RESTARTS_MODULE ? restartRecordOf(entry.id) : null
    const row = found ? this.#deps.record.restart(found.record) : null
    const open = row && row.project === project && ((found!.kind === 'ask' && row.status === 'asked') || (found!.kind === 'failed' && row.status === 'stuck'))
    if (!row || !open) return { ok: false, why: 'That was answered already or is no longer open. Nothing was restarted.' }
    const name = this.#deps.nameOf(row.module)
    if (text === RESTART_CHOICES.no) {
      this.#deps.record.restartMoved(row.id, found!.kind === 'ask' ? 'declined' : 'failed')
      if (found!.kind === 'ask') this.#tell(row, `The person answered Not now to your ask to restart ${name}. Nothing was restarted.`)
      this.say(project)
      return { ok: true, said: 'Left as it is. Nothing was restarted.' }
    }
    if (text !== RESTART_CHOICES.yes) return { ok: false, why: `Answer with ${RESTART_CHOICES.yes} or ${RESTART_CHOICES.no}.` }
    if (found!.kind === 'ask') {
      this.#deps.record.restartMoved(row.id, 'going')
      this.say(project)
      this.#deps.marksChanged()
      const ended = await this.#ended(row.id, row.module)
      this.#tell(row, `The person let your ask to restart ${name} go ahead. ${ended.said}`)
      return ended.outcome.ok ? { ok: true, said: ended.said } : { ok: false, why: ended.said }
    }
    /* A stuck module restarted by the person: their own restart, not an agent's, and no longer waiting. */
    this.#deps.record.restartMoved(row.id, 'failed')
    this.say(project)
    const outcome = await this.#deps.restart(row.module)
    const said = outcomeSaid(name, outcome, this.#deps.containers(row.module))
    return outcome.ok ? { ok: true, said } : { ok: false, why: said }
  }
}
