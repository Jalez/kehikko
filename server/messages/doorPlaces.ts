import type { Database } from 'bun:sqlite'
import { listCanvases, readSubject, spaceOfSubject, type Canvas } from '../projects/canvases.ts'
import { spaceTreeView } from '../projects/spaces.ts'
import { placeSpaceIds, spaceAgrees, spaceAt, spaceFromEpicParts, spaceSaid, type SpaceNode } from 'kehikot-module-protocol'
import { relocate } from '../../src/shared/spaceHeld.ts'
import { projectById, type Project } from '../projects/projects.ts'
import { sessionIdOf } from './agentMessages.ts'
import { type Recorded, issuerOf, sessionOf } from './placeRecords.ts'
export {
  PLACE_TOKEN, PLACE_PARAM, RECORDED_PLACE_PATH, touchToken, tokenUsedAt, newestFirst, ensureDoorPlaces,
  doorToken, type Recorded, type DoorSession, wellFormed, issue, tokensOf, keepSaid, saidLast, issuerOf,
  openSession, sessionOf, addressOf, addressHeld, record, settledPlace,
} from './placeRecords.ts'

/** The project a uid names on this host, or null. */
export function projectByUid(db: Database, uid: string): Project | null {
  const row = db.query<{ id: number }, [string]>('select id from projects where uid = ?').get(uid)
  return row ? projectById(db, row.id) : null
}

/** A place, read against this host now. */
export interface Here {
  /** The token the call carried, or null for a recorded MCP session. */
  token: string | null
  /** Whose record it is: a module's (by token), or the host's record of this MCP session. */
  via: 'token' | 'session'
  /** The module that keeps the record, for `via: 'token'`. */
  module: string | null
  conversation: string | null
  project: Project
  epic: string | null
  parts: string[]
  /** The key the place was recorded with; `canvas` is null when no kehikko of the project has it any more. */
  key: string | null
  canvas: Canvas | null
  /** The space by its path of ids: the record's, when it agrees with its epic and parts, else the one they make. Null: none. */
  space?: string[] | null
  /** The conversation named this place itself (`set_my_place`), for `via: 'session'`: what it may send messages from. */
  named?: boolean
}

/** A record's space by ids: its own when it says what its epic and parts say, else the one they make (protocol 2.89.0). */
export function spaceOfRecord(place: { epic: string | null; parts: readonly string[]; space?: readonly string[] | null }, tree?: readonly SpaceNode[]): string[] | null {
  /* With the project's tree, where the recorded space is NOW, after a move at any depth (`relocate`). */
  if (tree && tree.length) {
    const held = relocate(tree, place)
    /* The tree read says where it is, or that it is not there: never the record's own words over it. */
    return held ? (held.picked.length === 1 ? [...held.ids, held.picked[0]!] : held.ids) : null
  }
  if (place.space && place.space.length && spaceAgrees(place.space, place.epic, place.parts)) return [...place.space]
  return spaceFromEpicParts(place.epic, place.parts)?.ids ?? null
}

/** A recorded place, as this host holds it now, or null when its project is not here any more. */
export function hereOf(db: Database, stored: Recorded, via: Here['via'], token: string | null = null, module: string | null = null): Here | null {
  const project = projectByUid(db, stored.projectUid)
  if (!project) return null
  const canvas = stored.kehikko === null ? null : (listCanvases(db).find((c) => c.project === project.id && c.key === stored.kehikko) ?? null)
  return { token, via, module, conversation: stored.conversation ?? null, project, epic: stored.epic, parts: [...stored.parts], key: stored.kehikko, canvas, space: spaceOfRecord(stored, spaceTreeView(project.path)), ...(via === 'session' && stored.named === true ? { named: true } : {}) }
}

/** Asks the module that issued a token what its record says now. Null: no record, or the module did not answer. */
export type AskRecord = (module: string, token: string, project: Project) => Promise<Omit<Recorded, 'projectUid'> | null>

/** Why a call that carried a token has no place: said in the answer rather than guessed past. */
export interface Unrecorded {
  token: string
  module: string
  why: string
}

/**
 * The place a door call is in — the record its token names, or its MCP
 * session's — or null with, for a token that could not be read, why.
 */
export async function resolveHere(
  db: Database,
  token: unknown,
  session: unknown,
  ask: AskRecord,
): Promise<{ here: Here | null; unrecorded: Unrecorded | null }> {
  const issued = issuerOf(db, token)
  if (issued) {
    const project = projectByUid(db, issued.projectUid)
    if (!project) return { here: null, unrecorded: { token: issued.token, module: issued.module, why: 'its project is not on this host any more' } }
    const said = await ask(issued.module, issued.token, project).catch(() => null)
    if (!said) {
      const unrecorded = { token: issued.token, module: issued.module, why: `${issued.module} has no record for it, or did not answer` }
      /* The module's record could not be read: the place this connection was settled in, if any, rather than none. */
      const bound = sessionOf(db, session)
      return { here: bound?.place ? hereOf(db, bound.place, 'session') : null, unrecorded }
    }
    return { here: hereOf(db, { ...said, projectUid: issued.projectUid }, 'token', issued.token, issued.module), unrecorded: null }
  }
  const bound = sessionOf(db, session)
  if (bound?.place) return { here: hereOf(db, bound.place, 'session'), unrecorded: null }
  return { here: null, unrecorded: null }
}

/** What the person has on screen: the open kehikko, its project, and that project's epic and parts. */
export interface Looking {
  canvas: Canvas
  project: Project | null
  epic: string | null
  /** `'project'` when the person has "All epics" open: then `epic` is null and that is not "no epic". */
  scope: 'epic' | 'project'
  parts: string[]
  /** The space on screen by its path of ids (protocol 2.89.0); null on none and on "All spaces". */
  space?: string[] | null
}

export function lookingAt(db: Database, open: number | null): Looking | null {
  if (open === null) return null
  const canvas = listCanvases(db).find((c) => c.id === open)
  if (!canvas) return null
  const project = canvas.project === null ? null : projectById(db, canvas.project)
  const subject = canvas.project === null ? null : readSubject(db, canvas.project)
  return {
    canvas,
    project,
    epic: subject?.epic ?? null,
    scope: subject?.scope ?? 'epic',
    parts: subject?.parts ?? [],
    space: subject ? (spaceOfSubject(subject)?.ids ?? null) : null,
  }
}

/** A place's space by its ids, at any depth: its own path, else the one its epic and parts make. `[]` is Root. */
export function placeIds(place: { epic: string | null; parts: readonly string[]; space?: readonly string[] | null }): string[] {
  return place.space?.length ? [...place.space] : placeSpaceIds({ epic: place.epic, parts: place.parts })
}

/** The person's place by ids: "All spaces" is Root, like a place with no space. */
const lookingIds = (looking: Looking): string[] => (looking.scope === 'project' ? [] : placeIds(looking))

/** Whether the person is looking at exactly this place: the same space, at any depth (Root included), on the same kehikko. */
export function sameAsLooking(here: Here, looking: Looking | null): boolean {
  if (!looking || looking.project?.id !== here.project.id) return false
  if (here.canvas && looking.canvas.id !== here.canvas.id) return false
  return placeIds(here).join('/') === lookingIds(looking).join('/')
}

/**
 * A space in words, one sentence shape at every depth: "space Auth › Login › Errors (auth/login/errors)", and Root as
 * "Root (the whole project)". Names come from the project's tree; a space it no longer has is said by its ids.
 */
export function spaceWordsAt(projectPath: string, ids: readonly string[]): string {
  if (!ids.length) return 'Root (the whole project)'
  const path = spaceAt(spaceTreeView(projectPath), ids)
  return `space ${path ? spaceSaid(path) : ids.join(' › ')} (${ids.join('/')})`
}

const placeWords = (projectPath: string, ids: readonly string[], kehikko: { name: string } | null): string =>
  `${spaceWordsAt(projectPath, ids)}${kehikko ? ` on kehikko "${kehikko.name}"` : ''}`

/** "This conversation belongs to …" — the protocol's `DOOR_PLACE_SAYS.belongs`, in the host's words for a project. */
export function belongsWords(here: Here): string {
  const lost = here.key && !here.canvas ? ` (its kehikko ${here.key} is not in the project any more)` : ''
  const whose = here.via === 'token' ? `as ${here.module ?? 'the module that started it'} records it` : 'as recorded for this connection'
  return `This conversation belongs to ${here.project.name} (${here.project.path}), ${placeWords(here.project.path, placeIds(here), here.canvas)}${lost} — ${whose}.`
}

/** Whether the person is looking at it, and what they are on if not. */
export function lookingWords(here: Here | null, looking: Looking | null): string {
  if (!looking) return 'No page of Kehikot has a kehikko open, so the person is not looking at anything there now.'
  const where = `${looking.project && looking.project.id !== here?.project.id ? `${looking.project.name}, ` : ''}${looking.project ? placeWords(looking.project.path, lookingIds(looking), looking.canvas) : `kehikko "${looking.canvas.name}"`}`
  if (!here) return `The person is looking at ${where}.`
  if (sameAsLooking(here, looking)) return 'The person is looking at this place now.'
  return `The person is looking at something else now (${where}); this conversation's place has not changed.`
}

/** The place as `GET /host/place` answers it: the protocol's `DoorPlace` (2.4.0). */
export function doorPlaceOf(here: Here, looking: Looking | null): Record<string, unknown> {
  const kehikko = (canvas: Canvas | null, key: string | null) => (key ? { key, ...(canvas ? { name: canvas.name } : {}) } : null)
  return {
    token: here.token,
    ...(here.conversation ? { conversation: here.conversation } : {}),
    /* The session's address as send_message takes it (#555, queue#59): one rule, `sessionIdOf`, for every door that shows a session. */
    ...(here.via === 'token' && here.module && here.token ? { address: { module: here.module, session: sessionIdOf(here.conversation, here.token) } } : {}),
    projectId: here.project.uid,
    project: here.project.path,
    projectName: here.project.name,
    epic: here.epic,
    parts: here.parts,
    kehikko: kehikko(here.canvas, here.key),
    /* The space with names, read off the project's tree (protocol 2.89.0); absent when the tree does not have it. */
    ...(() => {
      const path = here.space ? spaceAt(spaceTreeView(here.project.path), here.space) : null
      return path ? { space: path } : {}
    })(),
    looking: looking
      ? {
          projectId: looking.project?.uid ?? null,
          project: looking.project?.path ?? null,
          epic: looking.epic,
          parts: looking.parts,
          ...(() => {
            const path = looking.space && looking.project ? spaceAt(spaceTreeView(looking.project.path), looking.space) : null
            return path ? { space: path } : {}
          })(),
          kehikko: kehikko(looking.canvas, looking.canvas.key ?? null),
        }
      : null,
  }
}
