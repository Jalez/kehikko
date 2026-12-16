import type { Database } from 'bun:sqlite'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { LIMITS, type ActivityItem } from 'kehikot-module-protocol'

import { idOf } from '../../src/shared/whatsNew.ts'

import { isHostQuestion, isReservedId, type HOST_LISTS } from '../../src/shared/hostIds.ts'
import type { Entry } from '../../src/shared/inbox.ts'
import type { Inbox } from '../inbox/inbox.ts'
import { machineHome } from '../inbox/machineHome.ts'
import type { UninstallOutcome } from './uninstall.ts'
import { answererSaid } from './whoAnswers.ts'

/**
 * `uninstall_module`: an agent uninstalls a module on the person's word (Jalez/kehikko#693).
 *
 * The person asked for it: "remove Flows, it's retired". Until now only a press on the page could
 * (`POST /host/uninstall` is the page's), and an agent could neither do it nor see why one failed.
 *
 *  - **On the person's word.** The call quotes the person's request (`request`), and the person reads it
 *    back on the item. Any registered module, retired or not.
 *  - **Never Kehikot itself** (a reserved id), and a module that has a container on the call's kehikko —
 *    the one the conversation is on, else the one open — only when the person's words NAME it (its name or
 *    id). A module on screen is the one most likely to be removed by a misreading.
 *  - **The same Uninstall as the press** (`uninstall.ts`): stopped, its copy, logs and registration
 *    removed, project data kept. It never stops a process Kehikot did not start: that refusal comes back
 *    with the process named (pid, command, folder; `whoAnswers.ts`), for the agent to tell the person.
 *  - **Marked as an agent's act**: ONE item per uninstall in the host's own list `kehikko.uninstalls`,
 *    "<agent> uninstalled <name>", quoting the request, with Reinstall and Keep it uninstalled. Reinstall
 *    puts it back as it was: its own registration written again when it ran from the person's folder,
 *    else installed from the list it came from (the official list, else the person's own). Either answer,
 *    or a dismissal, takes the item away.
 *
 * The record is `agent_uninstalls` in `frame.sqlite` (machine-level, as the modules are), so a Reinstall
 * is answered after a restart. What an agent wrote is text: clipped, never markup.
 */

export const UNINSTALLS_MODULE: (typeof HOST_LISTS)[number] = 'kehikko.uninstalls'
export const UNINSTALL_CHOICES = { yes: 'Reinstall', no: 'Keep it uninstalled' } as const
export const uninstalledId = (record: number): string => `uninstalled:${record}`
const recordOf = (id: string): number | null => (/^uninstalled:([1-9]\d{0,14})$/.exec(id) ? Number(id.slice('uninstalled:'.length)) : null)

/** The person's words, as the call quotes them. */
export const REQUEST_LEAST = 4
export const REQUEST_MOST = 300

export interface AgentUninstallDeps {
  db: Database
  inbox: Pick<Inbox, 'report'>
  changed(project: number, rev: number): void
  /** The projects the host speaks of this computer's modules in (the open ones, else the first). */
  where(): number[]
  /** What is registered now, with each module's name. */
  registered(): Promise<{ id: string; name: string }[]>
  /** The one Uninstall (`uninstallDesk().uninstall`), with who it is for, for the log. */
  uninstall(id: string, by: string): Promise<UninstallOutcome>
  /** Install it again from the list it came from: the official list, else the person's own. */
  install(id: string): Promise<{ ok: true } | { ok: false; why: string }>
  /** Where registrations are, for an own folder's registration written back. */
  registry: string
  /** The registry changed: sweep, and let the pages look again. */
  registryChanged(): Promise<void> | void
  now?: () => number
}

/** Who calls, as the door resolved it. */
export interface UninstallCaller {
  /** "<agent module's name>'s conversation", or "An agent". */
  by: string
  /** The project the conversation is in, when it is in one: the item is said there too. */
  project: number | null
  /** The modules with a container on the call's kehikko. */
  onKehikko: ReadonlySet<string>
}

interface Row {
  id: number
  module: string
  name: string
  by: string
  request: string
  url: string | null
  own: string | null
  at: number
  status: 'done' | 'reinstalled' | 'kept'
  projects: string
}

type Said = { ok: true; said: string } | { ok: false; why: string }

const plain = (text: string, max: number): string => {
  const flat = text.replace(/[\p{C}\s]+/gu, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

/** Whether the person's words name the module: its name, its id, or the id's last part. */
export function namesModule(request: string, id: string, name: string): boolean {
  const said = request.toLowerCase()
  return [name, id, id.slice(id.lastIndexOf('.') + 1)].some((one) => one.length >= 3 && said.includes(one.toLowerCase()))
}

export function ensureAgentUninstalls(db: Database): void {
  db.exec(`
    -- A module an agent uninstalled on the person's word, for its Inbox item's Reinstall (agentUninstalls.ts).
    create table if not exists agent_uninstalls (
      id       integer primary key autoincrement,
      module   text    not null,
      name     text    not null,
      by       text    not null,
      request  text    not null,
      url      text,
      own      text,
      at       integer not null,
      status   text    not null,
      projects text    not null
    )
  `)
}

function itemOf(row: Row): ActivityItem {
  const label = plain(`${row.by} uninstalled ${row.name}`, LIMITS.ACTIVITY_LABEL)
  const text = plain(`${row.by} uninstalled ${row.name} on your word: “${row.request}”.${row.own ? ` Its folder ${row.own} is kept.` : ''} Reinstall puts it back.`, LIMITS.ACTIVITY_QUESTION)
  return {
    id: uninstalledId(row.id),
    state: 'attention',
    priority: 'low',
    label,
    detail: plain(`On your word: “${row.request}”`, LIMITS.ACTIVITY_DETAIL),
    since: row.at,
    question: { text, choices: [UNINSTALL_CHOICES.yes, UNINSTALL_CHOICES.no], to: { module: UNINSTALLS_MODULE, session: uninstalledId(row.id) } },
  } as ActivityItem
}

export class AgentUninstalls {
  readonly #deps: AgentUninstallDeps
  readonly #now: () => number

  constructor(deps: AgentUninstallDeps) {
    this.#deps = deps
    this.#now = deps.now ?? Date.now
    ensureAgentUninstalls(deps.db)
  }

  #rows(): Row[] {
    return this.#deps.db.query<Row, []>('select * from agent_uninstalls order by id').all()
  }

  #projectsOf(row: Row): number[] {
    try {
      const read: unknown = JSON.parse(row.projects)
      return Array.isArray(read) ? read.filter((one): one is number => Number.isInteger(one)) : []
    } catch {
      return []
    }
  }

  /** The host's own list in one project, as the records say it: every uninstall not yet answered. */
  say(project: number): void {
    const items = this.#rows()
      .filter((row) => row.status === 'done' && this.#projectsOf(row).includes(project))
      .map(itemOf)
    const out = this.#deps.inbox.report(project, UNINSTALLS_MODULE, 'Kehikot', items, { origin: 'host' })
    this.#deps.changed(project, out.rev)
  }

  /** `uninstall_module`: the same Uninstall as the press, for an agent, on the person's quoted word. */
  async run(caller: UninstallCaller, args: { module?: unknown; request?: unknown }): Promise<Said> {
    const nothing = (why: string): Said => ({ ok: false, why: `${why} Nothing was uninstalled.` })
    const raw = typeof args.module === 'string' ? args.module.trim() : ''
    const request = typeof args.request === 'string' ? plain(args.request, REQUEST_MOST + 1) : ''
    if (!raw || raw.length > 64) return nothing('uninstall_module needs module: one module id, as read_canvas prints it.')
    if (request.length < REQUEST_LEAST || request.length > REQUEST_MOST) {
      return nothing(`uninstall_module needs request: the person’s own words asking for it, quoted, ${REQUEST_LEAST} to ${REQUEST_MOST} characters. They read it back.`)
    }
    /* A `roadmap.<name>` id from before the rename is the same module. */
    const id = idOf(raw)
    if (isReservedId(id)) return nothing('Kehikot itself is not uninstalled by an agent.')
    const found = (await this.#deps.registered()).find((one) => one.id === id)
    if (!found) return nothing(`${id} is not registered on this computer.`)
    if (caller.onKehikko.has(id) && !namesModule(request, id, found.name)) {
      return nothing(`${found.name} has a container on the kehikko this conversation is on, and the person’s words do not name it. Uninstall it only when they ask for it by name.`)
    }
    const done = await this.#deps.uninstall(id, `${caller.by} on the person’s word`)
    if (!done.ok) {
      const named = done.answerer
        ? ` Kehikot does not stop a process it did not start, and neither does this tool: tell the person it is ${answererSaid(done.answerer)}; once they stop it there, call this again.`
        : ''
      return { ok: false, why: `${done.why}${named}` }
    }
    /* About this computer: said in ONE project — the caller's, else where the person is (`machineHome`). */
    const home = caller.project ?? machineHome([], this.#deps.where())
    const projects = home === null ? [] : [home]
    this.#deps.db
      .query('insert into agent_uninstalls (module, name, by, request, url, own, at, status, projects) values (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, done.name, plain(caller.by, 80), request, done.url ?? null, done.own ?? null, this.#now(), 'done', JSON.stringify(projects))
    for (const project of projects) this.say(project)
    return { ok: true, said: `${done.said} The person’s Inbox says you uninstalled it on their word, with Reinstall.` }
  }

  /** The person's answer on an uninstall's item: Reinstall puts it back as it was; Keep it uninstalled lets it go. */
  async answer(entry: Entry, text: string): Promise<Said> {
    const found = isHostQuestion(entry, 'answer') && entry.module === UNINSTALLS_MODULE ? recordOf(entry.id) : null
    const row = found === null ? null : this.#rows().find((one) => one.id === found && one.status === 'done')
    if (!row) return { ok: false, why: 'That was answered already. Nothing was changed.' }
    if (text !== UNINSTALL_CHOICES.yes && text !== UNINSTALL_CHOICES.no) return { ok: false, why: `Press “${UNINSTALL_CHOICES.yes}” or “${UNINSTALL_CHOICES.no}”.` }
    let said = `${row.name} stays uninstalled.`
    if (text === UNINSTALL_CHOICES.yes) {
      const back = await this.#reinstall(row)
      if (!back.ok) return back
      said = back.said
    }
    this.#deps.db.query('update agent_uninstalls set status = ? where id = ?').run(text === UNINSTALL_CHOICES.yes ? 'reinstalled' : 'kept', row.id)
    for (const project of this.#projectsOf(row)) this.say(project)
    return { ok: true, said }
  }

  async #reinstall(row: Row): Promise<Said> {
    if ((await this.#deps.registered()).some((one) => one.id === row.module)) return { ok: true, said: `${row.name} is installed again already.` }
    if (row.own && row.url) {
      /* It ran from the person's own folder, which was kept: its registration, as it was, written back. */
      const file = join(this.#deps.registry, `${row.module}.json`)
      const tmp = `${file}.reinstalling-${process.pid}`
      await mkdir(this.#deps.registry, { recursive: true })
      await writeFile(tmp, `${JSON.stringify({ url: row.url, dir: row.own }, null, 2)}\n`)
      await rename(tmp, file)
      await this.#deps.registryChanged()
      return { ok: true, said: `${row.name} is registered again from ${row.own}.` }
    }
    const begun = await this.#deps.install(row.module)
    return begun.ok ? { ok: true, said: `${row.name} is being installed again.` } : { ok: false, why: `${row.name} was not reinstalled: ${begun.why}` }
  }
}
