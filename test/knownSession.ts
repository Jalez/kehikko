import type { Database } from 'bun:sqlite'
import { randomBytes } from 'node:crypto'

import { heard } from '../server/messages/addresses.ts'
import { ensureDoorPlaces, issue } from '../server/messages/doorPlaces.ts'

/**
 * A session the host heard from in a project, as a test needs one to address a message to it: a token
 * its module issued there, read to be that session at that place (`addresses.ts`). The token is returned.
 */
export function knownSession(
  db: Database,
  project: { uid: string | null },
  module: string,
  session: string,
  place: { epic?: string | null; parts?: string[]; key?: string | null; space?: string[] | null } = {},
): string {
  ensureDoorPlaces(db)
  const token = randomBytes(18).toString('base64url')
  if (!project.uid || !issue(db, token, module, project.uid)) throw new Error(`could not issue a token for ${module} in that project`)
  heard(db, token, session, { epic: place.epic ?? null, parts: place.parts ?? [], key: place.key ?? null, space: place.space ?? null })
  return token
}
