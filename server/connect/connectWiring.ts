import type { Database } from 'bun:sqlite'
import type { MessagePlace } from 'kehikot-module-protocol'

import { CONNECT_INBOX_MODULE, CONNECT_SAYS } from '../../src/shared/connect.ts'
import { hostPath } from '../base/hostData.ts'
import type { Inbox } from '../inbox/inbox.ts'
import { listProjects } from '../projects/projects.ts'
import { readSpaces } from '../projects/spacesFile.ts'
import type { Desk } from '../base/routes.ts'
import { connectDesk } from './connectRoutes.ts'
import type { Starter } from './deliver.ts'
import { ConnectStore } from './connectStore.ts'

export interface ConnectWiring {
  db: Database
  inbox: Pick<Inbox, 'report'>
  /** The page told a project's Inbox changed. */
  inboxChanged(project: number, rev: number): void
  tell(project: number, place: MessagePlace, body: string, from: { module: string; name: string }): { ok: true; id: number } | { ok: false; why: string }
  /** Where an app on this machine reaches this host, for the page's setup words. */
  address(): string
  /** Starting a conversation in a space nobody is in, for an app the person allowed to. */
  starter: Starter
}

/** Connected apps, as this host runs them: its store in `frame.sqlite`, its Inbox list, its news to agents. */
export function connectWiring(deps: ConnectWiring): Desk {
  return connectDesk(
    {
      store: new ConnectStore(deps.db),
      projects: () => listProjects(deps.db),
      tree: (root) => {
        const read = readSpaces(root)
        return read.state === 'read' ? read.file.spaces : null
      },
      /* In the project, under the host's own folder: `<project>/.kehikot/kehikko/arrivals/<app>/`. */
      attachments: (root, app) => hostPath(root, 'arrivals', app),
      report: (project, items) => deps.inboxChanged(project, deps.inbox.report(project, CONNECT_INBOX_MODULE, CONNECT_SAYS.by, items, { origin: 'host' }).rev),
      tell: deps.tell,
      starter: deps.starter,
    },
    deps.address,
  )
}
