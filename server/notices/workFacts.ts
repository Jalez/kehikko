import type { Database } from 'bun:sqlite'

import { tokensOf } from '../messages/doorPlaces.ts'
import { Sessions, type SessionsDeps } from './sessions.ts'

/**
 * The live conversations of a project and the folders they work in, for the space picker's checkouts
 * (`server/trackers/checkouts.ts`): the facts every module that says the notice board says when it is
 * asked (protocol 2.114.0), whatever program a conversation runs in.
 *
 * Its own `Sessions`, apart from the board's, and asked only while somebody looks: opening a list must not
 * change what the board tells agents, nor what it asks of their modules. Each conversation is asked at most
 * once a minute (`NOTICE_LIMITS.FACTS_EVERY_MS`); a module that says no facts is not asked, and its
 * conversations are then not known to work anywhere. A module that pushes its sessions' moves (protocol
 * 2.179.0, `pushes`, the same the board reads) has a conversation asked only when it moved, and by the safety
 * net: a list opened on every Inbox report or tracker reading asks it nothing more.
 */
export interface WorkDeps extends Pick<SessionsDeps, 'asksOf' | 'originOf' | 'now' | 'fetch' | 'pushes'> {
  db: Database
  projectOf(project: number): { uid: string; path: string } | null
}

/** How many of a project's conversations are asked, the most recently used. */
const ASKED = 64

export interface Working {
  key: string
  folders: string[]
  /** The space it is filed in, by its path of ids. */
  space: string[] | null
}

export function runningSessions({ db, projectOf, ...deps }: WorkDeps) {
  const sessions = new Sessions({ ...deps, nameOf: () => null, baseBranch: () => null, spelled: (_project, ref) => ref })
  return async (project: number) => {
    const at = projectOf(project)
    if (!at) return []
    await sessions.look({ id: project, path: at.path }, tokensOf(db, at.uid, ASKED), true, () => undefined)
    return sessions.running(project)
  }
}

export function workOf(deps: WorkDeps): (project: number) => Promise<Working[]> {
  const running = runningSessions(deps)
  return async (project) => {
    return (await running(project)).map((one) => ({
      key: `${one.module}\n${one.session}`,
      folders: (one.facts?.work ?? []).map(({ folder }) => folder),
      space: one.place?.space ? [...one.place.space] : null,
    }))
  }
}
