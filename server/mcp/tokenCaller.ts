import type { Database } from 'bun:sqlite'
import { LIMITS } from 'kehikot-module-protocol'

import { tag, type Tag } from '../base/traffic.ts'
import { isDoorPath } from './doorConnections.ts'
import { doorToken, issuerOf, PLACE_PARAM, saidLast } from '../messages/doorPlaces.ts'

/**
 * Who a door call is from, for the record of traffic, by the place token on it: the session of the module that
 * issued it. Read from this host's own database and never asked of the module, so it can be said of every call.
 *
 * A call nothing names is held until the process at the other end of its connection is found, which starts an
 * `lsof` (`callers.ts`). A door's answer ends its connection (`doorConnections.ts`), so that is once per call, not
 * once per connection: 15 ms on each call at a module's door, until its token named it here. Said as the request
 * arrives, for the host's door and every module's; the host's own door says it again with the place read now.
 */

/** A session named by its token, in the place said of it. */
export function sessionTag(module: string, place: string | null, nameOf: (module: string) => string): Tag {
  const name = `${nameOf(module)} session${place ? ` on ${place}` : ''}`.slice(0, LIMITS.TRAFFIC_CALLER)
  return { by: module, via: 'process', caller: { kind: 'session', name, how: 'token', ...(place ? { place } : {}) } }
}

/** The caller a token names, its place as its module last said it; null for a token this host never issued. */
export function tokenCaller(db: Database, token: string | null, nameOf: (module: string) => string): Tag | null {
  const issued = issuerOf(db, token)
  if (!issued) return null
  const said = saidLast(db, issued.token)
  const kehikko = said?.kehikko
    ? (db
        .query<{ name: string }, [string, string]>('select c.name as name from canvases c join projects p on p.id = c.project_id where p.uid = ? and c.key = ?')
        .get(issued.projectUid, said.kehikko)?.name ?? said.kehikko)
    : null
  const place = [kehikko, said?.epic].filter(Boolean).join(' · ').slice(0, LIMITS.TRAFFIC_CALLER) || null
  return sessionTag(issued.module, place, nameOf)
}

/** Say who a request at an agent's door is from: the token on its address, or the one its MCP session proved at the host's door. */
export function nameDoorCaller(db: Database, request: Request, nameOf: (module: string) => string): void {
  const url = new URL(request.url)
  if (!isDoorPath(url.pathname)) return
  const named = tokenCaller(db, doorToken(db, url.searchParams.get(PLACE_PARAM), request.headers.get('mcp-session-id'), null), nameOf)
  if (named) tag(request, named)
}
