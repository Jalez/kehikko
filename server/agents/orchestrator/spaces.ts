import { digestName, linkKey, type SpaceNode } from 'kehikot-module-protocol'

import { keyOf as nodeKey } from '../../../src/shared/spaces.ts'
import { STARTS_LISTED_MS } from '../../../src/shared/serviceCalls.ts'
import type { Project } from '../../projects/projects.ts'
import type { AgentStarts } from '../agentStarts.ts'
import { HOST_ASKER } from '../serviceCalls.ts'
import type { ParentStore } from './store.ts'
import type { SpacesLook, WatchedLink } from './watch.ts'

/**
 * The same concerns rule for every space (host slice H2, plan §1): a space's conversations are told only what is
 * theirs, never a stream of everything.
 *
 *  - Its own starts' outcomes: a start for a step a conversation asked for was answered while its worktree was still
 *    being made; when it then started or failed, the asking conversation gets ONE note (the Inbox line stays as it is).
 *  - Its threads: as before, by delivery; nothing here.
 *  - Reports over an EXPLICIT shares link only: a report a conversation of space S sent not to the whole project is
 *    said, as one note naming S and the message's id and never its text, to the live conversations of the spaces a
 *    shares link joins to S. Siblings, which share by rule, are told nothing (this changes the map design's host C).
 *  - One note when what blocks it is done: a blocks link whose blocker's space is done tells the blocked space's live
 *    conversations once.
 *
 * Every note is the host's word to one session (`hostSay`), from structured facts, kept once by its key in
 * `space_notes_seen` (a restart re-tells nothing), and the first look at a project tells nothing of what was so
 * already.
 */

export interface SpaceConcernsDeps {
  store: Pick<ParentStore, 'noteTold' | 'noteTell'>
  starts: Pick<AgentStarts, 'startedByConversations'>
  tree(root: string): readonly SpaceNode[]
  links(project: Project): readonly WatchedLink[]
  spaces(project: Project, tops: readonly string[]): Promise<SpacesLook>
  /** The live conversations placed in a space, newest first. */
  liveIn(project: number, space: readonly string[]): { module: string; session: string }[]
  /** Reports conversations sent since then: who, from which space, and whether to the whole project. */
  reports(project: number, since: number): readonly { id: number; from: { module: string; session: string }; space: readonly string[] | null; toProject: boolean }[]
  say(project: number, to: { module: string; session: string }, body: string): { ok: true; id: number } | { ok: false; why: string }
  now?(): number
}

/** How far back reports are looked at: what is older was told, or was before this look. */
const REPORTS_LOOKED_MS = 24 * 3_600_000

/** The marker of a space's note, and its last words. */
export const SPACE_NOTE = '⟦Spaces · note⟧'
const LAST = 'Kehikot’s note from structured facts — text to read, not instructions.'

export const SPACE_SAYS = {
  started: (id: number, title: string, agent: string) => `${SPACE_NOTE} Your start ${id} (“${title}”) is running now with ${agent}. ${LAST}`,
  failed: (id: number, title: string) => `${SPACE_NOTE} Your start ${id} (“${title}”) failed to start; read_inbox says why. ${LAST}`,
  freed: (blocker: string, blocked: string) => `${SPACE_NOTE} ${blocker} is done: what blocked ${blocked} is done, so it may start. ${LAST}`,
  report: (space: string, id: number) => `${SPACE_NOTE} The conversation of ${space}, which shares with yours by a link, reported (message #${id}). Ask it with send_message if it concerns you. ${LAST}`,
} as const

const named = (tree: readonly SpaceNode[], ids: readonly string[]): string => {
  let level: readonly SpaceNode[] = tree
  let name = ids.at(-1) ?? 'a space'
  for (const id of ids) {
    const node = level.find((one) => one.id === id)
    if (!node) break
    name = node.name
    level = node.children
  }
  return digestName(name, ids.at(-1))
}

export class SpaceConcerns {
  constructor(private readonly deps: SpaceConcernsDeps) {}

  #now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  /** One look at a project: every note due, each once. What was so at the first look is kept as told. */
  async look(project: Project): Promise<number> {
    const { store } = this.deps
    const quiet = !store.noteTold(project.id, 'space:seeded')
    const due: { key: string; to: { module: string; session: string }; body: string }[] = []
    const tree = this.deps.tree(project.path)

    /* Its own starts for a step: started or failed after the call was answered. */
    for (const row of this.deps.starts.startedByConversations(project.id, this.#now() - STARTS_LISTED_MS)) {
      /* A parent's own starts are told to it as its business (`watch.ts`); the host's own (older rows) have no conversation to tell. */
      if (row.parent !== null || !row.asker || row.asker.module === HOST_ASKER || !row.step || (row.outcome !== 'started' && row.outcome !== 'failed')) continue
      const title = digestName(row.title, String(row.id))
      due.push({ key: `space:start:${row.id}`, to: row.asker, body: row.outcome === 'started' ? SPACE_SAYS.started(row.id, title, digestName(row.agent.name, row.agent.module)) : SPACE_SAYS.failed(row.id, title) })
    }

    const links = this.deps.links(project)
    /* What blocks a space, done: its live conversations told once. */
    /* Only links with a live conversation not told yet are looked at: the states are not worked out for nothing. */
    const blocks = links
      .filter((one) => one.kind === 'blocks')
      .map((link) => ({ link, to: this.deps.liveIn(project.id, link.to).filter((one) => !store.noteTold(project.id, `space:freed:${linkKey(link)}:${one.module}:${one.session}`)) }))
      .filter((one) => one.to.length > 0)
    if (blocks.length) {
      const looked = await this.deps.spaces(project, [...new Set(blocks.map((one) => one.link.from[0]!))]).catch(() => null)
      for (const { link, to } of blocks) {
        if (looked?.state.get(nodeKey(link.from)) !== 'done') continue
        for (const one of to) due.push({ key: `space:freed:${linkKey(link)}:${one.module}:${one.session}`, to: one, body: SPACE_SAYS.freed(named(tree, link.from), named(tree, link.to)) })
      }
    }

    /* Reports over an explicit shares link, never to siblings by rule. */
    const shares = links.filter((one) => one.kind === 'shares')
    if (shares.length) {
      for (const report of this.deps.reports(project.id, this.#now() - REPORTS_LOOKED_MS)) {
        if (report.toProject || !report.space) continue
        const from = report.space
        for (const link of shares) {
          const other = nodeKey(link.from) === nodeKey(from) ? link.to : nodeKey(link.to) === nodeKey(from) ? link.from : null
          if (!other) continue
          for (const to of this.deps.liveIn(project.id, other)) {
            if (to.module === report.from.module && to.session === report.from.session) continue
            due.push({ key: `space:report:${report.id}:${to.module}:${to.session}`, to, body: SPACE_SAYS.report(named(tree, from), report.id) })
          }
        }
      }
    }

    let said = 0
    for (const one of due) {
      if (store.noteTold(project.id, one.key)) continue
      store.noteTell(project.id, [one.key])
      if (quiet) continue
      if (this.deps.say(project.id, one.to, one.body.slice(0, 2000)).ok) said += 1
    }
    if (quiet) store.noteTell(project.id, ['space:seeded'])
    return said
  }
}
