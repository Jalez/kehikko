import type { Database } from 'bun:sqlite'
import type { MessagePlace } from 'kehikot-module-protocol'

import { CONNECT_INBOX_MODULE, CONNECT_SAYS, type ConnectedAppShown } from '../../src/shared/connect.ts'
import { hostPath } from '../base/hostData.ts'
import type { Inbox } from '../inbox/inbox.ts'
import { listProjects } from '../projects/projects.ts'
import { readSpaces } from '../projects/spacesFile.ts'
import type { Desk } from '../base/routes.ts'
import { connectDesk } from './connectRoutes.ts'
import { answerMade, connectApp, type AppConnected, type ConnectAppAsk, type ConnectAppDeps } from './connectApp.ts'
import { clearTests, type Conversation, type Starter } from './deliver.ts'
import { ConnectStore } from './connectStore.ts'
import { editRoutes, shown, type RouteEdit, type RouteEdited } from './routing.ts'

export interface ConnectWiring {
  db: Database
  inbox: Pick<Inbox, 'report'>
  /** The page told a project's Inbox changed. */
  wakes: { inboxChanged(project: number, rev: number): void }
  /** Which conversation speaks for a space. */
  orchestration: { spokesOf(project: number, space: readonly string[]): Conversation | null }
  tell(project: number, place: MessagePlace, body: string, from: { module: string; name: string }, to: Conversation): { ok: true; id: number } | { ok: false; why: string }
  /** Where an app on this machine reaches this host, for the page's setup words. */
  address(): string
  /** Starting a conversation in a space nobody is in, for an app the person allowed to. */
  starter: Starter
  /** A module's name as a person reads it, for who connected an app. */
  nameOf(module: string): string | null
}

/** Connected apps as the host's own door answers about them: never a key. */
export interface ConnectDoor {
  /** Each app as the page is shown it, its projects by name. */
  list(): (Omit<ConnectedAppShown, 'projects' | 'spaces'> & { projects: string[] })[]
  /** One route edited for an agent (`editRoutes`); a start turned on is refused while the person's rule is never. */
  route(edit: RouteEdit): (Extract<RouteEdited, { ok: true }> & { project: string }) | { ok: false; why: string }
  /** An app connected to the caller's project, its key written to its env file and said nowhere. `module`: whose conversation asks. */
  connect(project: { id: number; name: string; path: string }, ask: ConnectAppAsk, module: string | null): Promise<AppConnected>
}

/** Connected apps, as this host runs them: its store in `frame.sqlite`, its Inbox list, its news to agents. */
export function connectWiring(deps: ConnectWiring): { desk: Desk; door: ConnectDoor; answer(item: string, text: string): Promise<ReturnType<typeof answerMade>> } {
  const own: ConnectAppDeps = {
    address: deps.address,
    store: new ConnectStore(deps.db),
    projects: () => listProjects(deps.db),
    tree: (root) => {
      const read = readSpaces(root)
      return read.state === 'read' ? read.file.spaces : null
    },
    /* In the project, under the host's own folder: `<project>/.kehikot/kehikko/arrivals/<app>/`. */
    attachments: (root, app) => hostPath(root, 'arrivals', app),
    report: (project, items) => deps.wakes.inboxChanged(project, deps.inbox.report(project, CONNECT_INBOX_MODULE, CONNECT_SAYS.by, items, { origin: 'host' }).rev),
    conversation: (project, space) => deps.orchestration.spokesOf(project, space),
    tell: (project, to, space, body, from) => deps.tell(project, { epic: space[0]!, space }, body, from, to),
    starter: deps.starter,
    after: (ms, run) => void (setTimeout(run, ms) as { unref?: () => void }).unref?.(),
  }
  /* A test sent before this start has no timer left: gone now, once the host is up. */
  own.after!(0, () => clearTests(own, 0))
  return { desk: connectDesk(own, deps.address), door: connectDoor(own, deps.nameOf), answer: async (item, text) => answerMade(own, item, text) }
}

/** What an agent may ask of the connected apps, over the same store and writer as the page. */
export function connectDoor(deps: ConnectAppDeps, called: (module: string) => string | null = () => null): ConnectDoor {
  const nameOf = (id: number | undefined) => deps.projects().find((one) => one.id === id)?.name ?? `project ${id}`
  return {
    list: () =>
      deps.store.apps().map((app) => {
        const { spaces: _, ...rest } = shown(deps, app)
        return { ...rest, projects: app.projects.map(nameOf) }
      }),
    route: (edit) => {
      if (edit.start === true && deps.starter?.never()) return { ok: false, why: `${CONNECT_SAYS.noStarts} Nothing was changed.` }
      const done = editRoutes(deps, edit)
      return done.ok ? { ...done, project: nameOf(done.app.projects[0]) } : done
    },
    connect: (project, ask, module) => {
      const agent = module ? called(module) : null
      return connectApp(deps, project, ask, agent ? `${agent}’s conversation` : 'An agent')
    },
  }
}
