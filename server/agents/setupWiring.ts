import type { Database } from 'bun:sqlite'

import { AGENT_SETUP, installsSkills } from 'kehikot-module-protocol'

import { nameFromId } from '../../src/shared/skills.ts'
import { because } from '../base/traffic.ts'
import type { TrackerNotices } from '../inbox/trackerNotices.ts'
import type { Inbox } from '../inbox/inbox.ts'
import { look, type Presence } from '../modules/discover.ts'
import type { ModuleBook } from '../modules/moduleBook.ts'
import type { moduleSettingsDesk } from '../modules/moduleSettings.ts'
import { readRegistrations } from '../modules/registrations.ts'
import { listCanvases } from '../projects/canvases.ts'
import { HOST_ID } from '../projects/kehikot.ts'
import { knownDoors, rememberedMcp } from '../projects/known.ts'
import { listProjects } from '../projects/projects.ts'
import { holderOf, refreshChoice, type SetupDeps } from '../settings/agentSetup.ts'
import { settingsRoute } from '../settings/agentSettings.ts'
import { agentKnows } from './agents.ts'
import { AgentSync, type ModuleSeen, type SyncDeps } from './agentSync.ts'
import { settingsInbox } from './settingsInbox.ts'
import { ownSkillDeclarations, withHost } from './ownSkills.ts'
import { doorName, heldName, nameRefusal, type Door } from './register.ts'
import { claudeSkillsDir, skillsRoute } from './skills.ts'

export interface SetupWiringDeps {
  db: Database
  book: Pick<ModuleBook, 'registered' | 'lastRegistry'>
  inbox: Inbox
  trackerNotices: TrackerNotices
  /** The host's own door, its origin and its version (`own`, `ownOrigin`, `HOST_VERSION` in `server.ts`). */
  own: Door
  ownOrigin: string
  hostVersion: string
  /** The kehikot a live page has open (`Openness`). */
  openness: { every(): number[] }
  wakes: { inboxChanged(project: number, rev: number): void }
  /** The modules that provide a service, by project and kehikko (`servicesHere` in `server.ts`), made further down. */
  servicesHere: (service: string, root: string | null, kehikko: string | null) => readonly { module: string; name: string; descriptor?: unknown }[]
  moduleSettings: Pick<ReturnType<typeof moduleSettingsDesk>, 'read'>
  /** The last sweep, or none yet, and a sweep (`sweeper.seen`, `sweep` in `server.ts`). */
  seen: () => Promise<{ presences: readonly Presence[] }> | null
  sweep: () => Promise<{ presences: readonly Presence[] }>
  /** Decide and act on a sweep (`govern`), and "Keep modules up to date automatically" turned on or off (`auto.turned`). */
  govern: (presences: readonly Presence[]) => void
  autoTurned: (on: boolean) => void
  knownName: (id: string) => string | null
  /** The modules that load skills, by name (`skillLoaderNames` in `server.ts`). */
  loaders: () => string[]
  /** A module's door as an agent is given it (`agentDoorUrl` in `server.ts`). */
  doorUrl: (id: string, url: string) => string
}

/**
 * The person's agent, kept set up: the skills a module offers and the presses on them, what the agent
 * sync reads of every module, where its Inbox lines go, whose choice it acts on, and the app-wide
 * agent Settings. Made at the point of the host's start where it always was.
 */
export function setupWiring(deps: SetupWiringDeps) {
  const { db, inbox, trackerNotices, own, ownOrigin, openness, wakes, moduleSettings, knownName } = deps
  const { registered } = deps.book
  const HOST_VERSION = deps.hostVersion
  const skillLoaderNames = deps.loaders
  const agentDoorUrl = deps.doorUrl

  /*
   * What the modules on an open kehikko declared for their headers, as the
   * pages say it, and the road an agent's `press_item` takes to a frame. See
   * `headers.ts`.
   */
  /*
   * The Claude Code skills a module offers, and the person's presses on them. See
   * `skills.ts`. The module's origin is its registration's and its skills are
   * what its manifest says now; nothing about either comes from the request.
   */
  const skillDesk = skillsRoute({
    nameOf: (id) => knownName(id) ?? nameFromId(id),
    loaders: skillLoaderNames,
    lookup: async (id) => {
      /* Kehikot's own skills: the host's, read from this host's own origin, never from the registry. */
      if (id === HOST_ID) return { ok: true, module: HOST_ID, name: 'Kehikot', origin: ownOrigin, skills: ownSkillDeclarations() }
      const registration = (await readRegistrations()).registrations.find((r) => r.id === id)
      if (!registration) return { ok: false, status: 404, why: `Nothing is registered as "${id}".` }
      const presence = await look(registration)
      if (!presence.module) {
        return {
          ok: false,
          status: 409,
          why: `${presence.name ?? id} is not answering, so this host cannot read the skills it offers. Start it and try again.`,
        }
      }
      return {
        ok: true,
        module: id,
        name: presence.module.name,
        origin: registration.url,
        skills: presence.module.declares.skills ?? [],
        installs: installsSkills(presence.module),
      }
    },
  })

  /*
   * Keeping every module's tools and skills set up in the person's agent, as the
   * app-wide Settings say. See `agentSync.ts` for when it runs and what it never
   * touches, and `agentSettings.ts` for where the settings are kept.
   */

  /** Every registered module as the sync reads it, and the host's own door first. */
  function seenOf(presences: readonly Presence[]): ModuleSeen[] {
    const doors = knownDoors(db)
    /* The door a module that is not running had when it last was, at the address
       its registration gives now. See `knownDoors`. */
    const remembered = (presence: Presence) =>
      presence.module ? null : rememberedMcp(doors.get(presence.id), registered.get(presence.id)?.url)
    const held = new Map<string, string | null>()
    for (const presence of presences) {
      const asleep = remembered(presence)
      held.set(presence.id, asleep ? doorName(presence.id, asleep.as) : heldName(presence, presence.id))
    }
    /* The host offers skills of its own (`ownSkills.ts`), fetched from its own origin like a module's. */
    const host: ModuleSeen = { id: own.module, name: 'Kehikot', answering: true, version: HOST_VERSION, door: own, refusal: null, origin: ownOrigin, skills: ownSkillDeclarations() }
    return [
      host,
      ...presences.map((presence): ModuleSeen => {
        const mcp = presence.module?.mcp ?? remembered(presence)
        const refusal = mcp ? nameRefusal(presence.id, mcp.as, held) : null
        return {
          id: presence.id,
          name: presence.module?.name ?? presence.name ?? presence.id,
          answering: Boolean(presence.module),
          version: presence.module?.version ?? null,
          door: mcp && !refusal ? { module: presence.id, as: doorName(presence.id, mcp.as), url: agentDoorUrl(presence.id, mcp.url), transport: mcp.transport } : null,
          refusal,
          origin: registered.get(presence.id)?.url ?? '',
          skills: presence.module?.declares.skills ?? [],
          installs: presence.module ? installsSkills(presence.module) : false,
        }
      }),
    ]
  }

  /**
   * Where the sync's Inbox lines go: the projects a page has open, else the
   * first project whose folder is there. The record is per project; these are
   * about the machine, so each caller says them in ONE of these
   * (`machineHome`), never in each: the panel shows every project's items.
   */
  function settingsProjects(): number[] {
    const open = new Set(openness.every())
    const canvases = listCanvases(db)
    const looking = [...new Set(canvases.filter((one) => open.has(one.id)).flatMap((one) => (one.project === null ? [] : [one.project])))]
    if (looking.length) return looking
    const first = listProjects(db).find((one) => !one.missing)
    return first ? [first.id] : []
  }

  /*
   * Whose choice the sync acts on: the agent module that provides `agent.setup` (protocol 2.91.0) and
   * holds it as its own settings, read at its door through the same desk as Settings › Modules; it is
   * changed only by the person's press in a form (`/host/module-settings/set`). `agentSetup.ts`.
   */
  const setupDeps: SetupDeps = {
    db,
    providers: () => deps.servicesHere(AGENT_SETUP, null, null).map((one) => ({ module: one.module, name: one.name, descriptor: one.descriptor })),
    read: async (module) => {
      const got = await moduleSettings.read(module, null)
      return got.ok ? { ok: true, values: got.values, problem: got.problem } : { ok: false, why: got.why }
    },
  }

  /** Whoever is waiting on what the agent sync says (an Uninstall, for its summary): each line goes to each, beside the Inbox. */
  const agentTold: string[][] = []
  function heardBy<T extends Pick<SyncDeps, 'tell' | 'trouble'>>(speech: T): T {
    return { ...speech, tell: (line: string) => {
      for (const told of agentTold) told.push(line)
      speech.tell(line)
    } }
  }

  const agentSync = new AgentSync({
    db,
    refresh: () => refreshChoice(setupDeps),
    /* The sweep it was poked by (`saw`), not one of its own: a sweep asks every module that is not
       answering, and at a cold start each module coming up poked it again. */
    modules: () => because('your agent’s setup', async () => seenOf((await (deps.seen() ?? deps.sweep())).presences)),
    known: () => agentKnows(),
    skillsRoot: () => claudeSkillsDir(),
    nameOf: knownName,
    loaders: skillLoaderNames,
    /* The host is never "no longer registered": its own skills are never tidied away. */
    registry: () => withHost(deps.book.lastRegistry),
    ...heardBy(settingsInbox(inbox, settingsProjects, (project, rev) => wakes.inboxChanged(project, rev))),
  })

  const settingsDesk = settingsRoute({
    db,
    status: () => agentSync.status(),
    setup: () => holderOf(setupDeps.providers()),
    noticesChanged: () => {
      for (const one of trackerNotices.restate(listProjects(db).map((project) => project.id))) wakes.inboxChanged(one.project, one.rev)
    },
    /* On: the rest of the open project starts now. Off: it is no longer warm,
       and the reaper stops it after the grace period like anything unneeded. */
    projectKnown: (project) => listProjects(db).some((one) => one.id === project),
    modulesChanged: () => {
      void deps
        .sweep()
        .then((view) => deps.govern(view.presences))
        .catch(() => null)
    },
    /* On: what the last checks found is decided again, now. Off: nothing waits. */
    updatesChanged: (on) => void deps.autoTurned(on),
    skillsAt: () => claudeSkillsDir(),
  })

  return { skillDesk, seenOf, settingsProjects, setupDeps, agentTold, agentSync, settingsDesk }
}
