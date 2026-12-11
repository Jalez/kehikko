import type { Database } from 'bun:sqlite'
import { tokenName } from 'kehikot-module-protocol/serve'

import { ensureDoorPlaces } from './doorPlaces.ts'
import type { Whom } from './knockWhom.ts'

const ensured = new WeakSet<Database>()

/**
 * A knock names a session also by each place token the host holds for it (protocol 2.163.0, `tokenName`).
 *
 * The host keeps a session by the conversation it was told (`sessionIdOf`); a delivering module keys it by its
 * program's id, which can change once the session settles. A knock naming only the host's id could name a session the
 * module did not find, and that session waited for the module's safety interval (five minutes). Every session a module
 * delivers to has a place token, and both sides name a token the same way, so the knock carries those names too.
 */
export function byToken(db: Database, whom: readonly Whom[] | undefined): readonly Whom[] | undefined {
  if (!whom?.some((one) => one.session !== undefined)) return whom
  if (!ensured.has(db)) ensureDoorPlaces(db)
  ensured.add(db)
  const tokens = db.query<{ token: string }, [string, string]>('select token from door_tokens where module = ? and session = ?')
  return whom.flatMap((one) => (one.session === undefined ? [one] : [one, ...tokens.all(one.module, one.session).map((row) => ({ module: one.module, session: tokenName(row.token) }))]))
}
