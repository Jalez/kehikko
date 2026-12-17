import type { Database } from 'bun:sqlite'
import { join } from 'node:path'

import { PROTOCOL } from 'kehikot-module-protocol'

import { moduleIconFor } from '../../src/shared/moduleIcon.ts'
import { nameFromId } from '../../src/shared/skills.ts'
import { installsDir } from '../base/machineDirs.ts'
import type { StartupTimeline } from '../base/startupTimeline.ts'
import type { Presence } from '../modules/discover.ts'
import { namedLine } from '../modules/lifecycle.ts'
import type { ManifestCache } from '../modules/manifests.ts'
import type { ModuleBook } from '../modules/moduleBook.ts'
import type { officialSource } from '../modules/officialSource.ts'
import { idOfFile, readRegistrations, type RegistrationSweep } from '../modules/registrations.ts'
import { noteOf } from '../modules/retired.ts'
import { sourceSoon } from '../modules/source.ts'
import { systemProcesses } from '../modules/takeover.ts'
import { isOwnCheckout, uninstalledModules } from '../modules/uninstall.ts'
import { readKept, readState } from '../projects/canvases.ts'
import { readInstances } from '../projects/instanceState.ts'
import { doorKept, forgetDoor, forgetUnregistered, known, remember, rememberDoor, settle, type Said } from '../projects/known.ts'
import { agentKnows, awarenessOf, type AgentAwareness } from './agents.ts'
import { awarenessAt, heldName, nameRefusal, type Door } from './register.ts'

/** The names of the services a module's manifest provides. */
const providedBy = (module: { services?: Record<string, unknown> }): string[] => Object.keys(module.services ?? {})

export interface SurveyDeps {
  db: Database
  book: ModuleBook
  startup: StartupTimeline
  manifests: ManifestCache
  official: Pick<ReturnType<typeof officialSource>, 'current' | 'retired'>
  /** "My modules", the person's own list (`myModules.ts`): read only by the host's wiring, and only when a sweep needs a name from it. */
  mine: () => readonly (Said & { id: string })[]
  /** An installed copy's manifest, read as text (`describeFolder` in `myModules.ts`). */
  describe: (dir: string) => (Said & { id: string }) | null
  /** The host's own door. See `hostDoor`. */
  own: Door
  /** A module's door as an agent is given it (`agentDoorUrl` in `server.ts`). */
  doorUrl: (id: string, url: string) => string
  /**
   * What the rest of the host does with a sweep's presences, once the book holds them and before what each
   * manifest declares is kept: the retired modules' offer, the update news for agents, the agent sync.
   */
  saw: (presences: readonly Presence[]) => void
  /** Where a module runs from was read again beside a sweep and says something new: the pages read again (`sourceSoon`). */
  sourcesMoved?: () => void
}

/** What a sweep answers: see `survey`. */
export interface Survey {
  /** Which sweep this was (`sweeps`): a page takes a reading only over an older one (`newerReading`). */
  swept: number
  /** Which host process swept (`HOST_BOOT`). */
  boot: string
  presences: (Presence & { state: string | null; agent: AgentAwareness })[]
  /** The host's own door and whether the agent has been told about it. See `hostDoor`. */
  host: { id: string; as: string; url: string; agent: AgentAwareness }
  sweep: RegistrationSweep
  /**
   * Whether this reading rests on the registry read whole: what lets the page say a module is not
   * installed here. False when the folder was there and could not be read (`unreadable`).
   */
  scanned: boolean
  removed: { id: string; name: string; at: number }[]
  protocol: number
}

/** A sweep of the host's book (`survey`), numbered from one. */
export function surveyor(deps: SurveyDeps): (kept?: boolean) => Promise<Survey> {
  /** Each sweep's number, so a page holding a newer reading can tell an older one that arrives after it. */
  const count = { sweeps: 0 }
  return (kept = false) => survey(deps, count, kept)
}

/**
 * Sweep the registry and ask every registered program what it is.
 *
 * In parallel, because the slow case is a module that is not running and the
 * host waits `MANIFEST_TIMEOUT_MS` for each of those. Serially, five stopped
 * modules would be twelve seconds of a person watching an empty canvas, and the
 * one thing this host must not do is make "not running" look like "broken".
 */
/**
 * Which host process made a reading. `swept` counts this process's sweeps and starts again at 1 when the host does,
 * so a page that outlived a restart compares sweeps only within one process: a reading from another one is newer
 * (`newerReading` in `src/host/registry.ts`). Without it the page held its old reading until the new host had swept
 * as often as the old one had (`dev/restart-same.drive.mjs`).
 */
export const HOST_BOOT = `${process.pid}-${Date.now()}`

async function survey(deps: SurveyDeps, count: { sweeps: number }, kept: boolean): Promise<Survey> {
  const { db, book, startup, official, own } = deps
  const { callers, registered, lastPresences, lastDeclared } = book
  /* Read at the sweep: the cache is made after the sweep that reads through it (`server.ts`). */
  const manifests = deps.manifests
  const swept = ++count.sweeps
  /* Before the registry is read: what was uninstalled after this is not registered again (`uninstalledModules`). */
  const readAt = Date.now()
  const found = await readRegistrations()
  startup.mark('registry read')
  /* From each module's kept manifest when it is fresh: see `manifests.ts`. `kept`: whatever is
     kept, however old — the sweep after the host's wait for one module, which changed nothing else. */
  manifests.keepOnly(found.registrations.map((registration) => registration.id))
  /* Copies: what follows writes names and icons onto them, and the kept one is what the module said. */
  const retiredNow = official.retired()
  const presences = await Promise.all(
    found.registrations.map(async (registration) => {
      const note = noteOf(retiredNow, registration.id, (id) => official.current().find((one) => one.id === id)?.name ?? null)
      /* Whose copy it is: the host's own under `installed/`, or a checkout somebody registered (Uninstall only unregisters that). */
      const own = isOwnCheckout(registration.dir, join(installsDir(), registration.id))
      return { ...(await manifests.read(registration, { kept })), ...(note ? { retired: note } : {}), ...(own ? { own: true as const } : {}) }
    }),
  )
  startup.mark('first sweep')
  const knows = agentKnows()

  callers.clear()
  registered.clear()
  for (const registration of found.registrations) {
    callers.set(registration.id, registration.url)
    registered.set(registration.id, registration)
  }

  /*
   * A name for the ones that could not give one.
   *
   * A module's name comes from the manifest it serves, so a module that is
   * asleep has none, and the page falls back to the id — a canvas labelled
   * `kehikot.checklist` and `kehikot.paper`. That was invisible until modules
   * started sleeping; now it is most of them.
   *
   * What a module IS is remembered — its name, its one-line summary and its
   * tags — and only for a presence that has none. What it currently offers —
   * its tools, its guidance, its protocol range — is a claim about a running
   * program, and the host does not make those on behalf of something that is
   * not answering. See `known.ts`.
   */
  const remembered = known(db)
  const listed = official.current()
  let mineList: readonly (Said & { id: string })[] | undefined
  for (const presence of presences) {
    if (presence.name) {
      remember(db, presence.id, presence.name, {
        summary: presence.summary,
        tags: presence.tags,
        icon: presence.icon ?? null,
        ...(presence.module ? { reacts: presence.module.reacts, services: providedBy(presence.module) } : {}),
      })
    } else {
      const was = remembered.get(presence.id)
      /* Not answering: the official list, then the installed copy's manifest read as text, then
         what was remembered. A remembered row is as old as the last answer, so it comes last, and
         the row is brought level with what won (`settle`). */
      const entry = listed.find((one) => one.id === presence.id)
      const mine = (mineList ??= deps.mine()).find((one) => one.id === presence.id)
      const dir = registered.get(presence.id)?.dir
      const installed = dir ? deps.describe(dir) : null
      const said = settle({
        listed: entry ?? mine ?? null,
        installed: installed?.id === presence.id ? installed : null,
        was: was ?? mine ?? null,
      })
      if (said) {
        presence.name = said.name
        presence.summary = said.summary
        presence.tags = said.tags
        presence.icon = said.icon
        /* What is remembered of the icon is only ever the module's own (`own`), never the list's: the
           machine directory's last-known icon is what the module itself last declared. */
        const changed =
          !was || was.name !== said.name || was.summary !== said.summary || was.icon !== said.own || was.tags.join('\n') !== said.tags.join('\n')
        if (changed && (was || entry || installed)) remember(db, presence.id, said.name, { summary: said.summary, tags: said.tags, icon: said.own })
      }
    }
    /* The icon the page draws: the module's own (as it answered, or as it last
       did), else the official list's. Resolved here, after remembering, so
       what is remembered is only ever what the module itself declared. */
    presence.icon = moduleIconFor(presence.icon, listed.find((one) => one.id === presence.id)?.icon)
    /* `discover.ts` knows only the registration, so its sentences about a module that is not
       running begin with the id. A person reads the name: "Notes is registered at…". */
    presence.line = namedLine(presence.line, presence.id, presence.name ?? nameFromId(presence.id))
    /* What a module that is not answering reacts to: what it last said, else what the official list says. */
    if (!presence.module) {
      const reacts = remembered.get(presence.id)?.reacts ?? listed.find((one) => one.id === presence.id)?.reacts
      if (reacts?.length) presence.reactsKnown = [...reacts]
    }
  }
  /* Where each running module's door is, for keeping it connected while the
     module sleeps (`knownDoors`, `agentSync.ts`). A running module that
     declares none has none to keep. */
  for (const presence of presences) {
    if (!presence.module) continue
    const kept = presence.module.mcp ? doorKept(presence.module.mcp) : null
    if (kept) rememberDoor(db, presence.id, kept)
    else forgetDoor(db, presence.id)
  }
  forgetUnregistered(db, found.registrations.map((r) => r.id))
  /* What the registry held, files the host would not read included: a module
     whose file is there is not uninstalled. Null when the folder could not be
     read, which says nothing about what was removed. */
  book.lastRegistry = found.unreadable
    ? null
    : new Set([...found.registrations.map((r) => r.id), ...found.rejected.map((one) => idOfFile(one.file))])
  lastPresences.clear()
  for (const presence of presences) lastPresences.set(presence.id, presence)
  /* The retired modules still installed: one Inbox item, put up or taken down. `retired.ts`.
     What an update of Kehikot or of a module changed for agents, said once. `agentNews.ts`.
     Whether anything the agent sync cares about moved. It runs only when so. `agentSync.ts`. */
  deps.saw(presences)
  /* What each module's manifest asks for, kept from the last sweep that READ
     one: a module that was slow to answer one sweep has not stopped having
     asked. Gone with the registration, or with a manifest this host refuses. */
  for (const id of [...lastDeclared.keys()]) {
    const now = lastPresences.get(id)
    if (!now || now.refused) lastDeclared.delete(id)
  }
  for (const presence of presences) {
    if (presence.module) lastDeclared.set(presence.id, presence.module.declares.uses)
  }

  /* What every door is called, so a module that ASKS for a name (`mcp.as`) can
     be told when it is another door's. See `nameRefusal` in `register.ts`. */
  const held = new Map<string, string | null>()
  for (const presence of presences) held.set(presence.id, heldName(presence, presence.id))
  const awareness = (presence: Presence): AgentAwareness => {
    const mcp = presence.module?.mcp ?? null
    const refusal = mcp ? nameRefusal(presence.id, mcp.as, held) : null
    if (refusal) return { kind: 'refused', why: refusal }
    return awarenessOf(mcp ? deps.doorUrl(presence.id, mcp.url) : null, presence.id, knows, mcp?.as)
  }

  return {
    swept,
    boot: HOST_BOOT,
    /*
     * Each module's kept state travels with its presence, because the page is
     * what greets a module and the greeting is where state has to be — a module
     * that had to ask for it afterwards would draw its defaults first and
     * correct them, which is the visible-flicker failure wearing a different
     * hat. This is the one thing the page carries that it does not read.
     */
    /* Whether the AGENT has been told about each module's MCP door, read from
       the agent's own configuration once per sweep. A module can be running
       perfectly and offering tools that no agent has been told exist; nothing
       errors, the tools are simply absent from the conversation. See
       `agents.ts`. */
    presences: await Promise.all(
      presences.map(async (presence) => {
        const registration = registered.get(presence.id)
        return {
          ...presence,
          state: readState(db, presence.id),
          /* Protocol 2.51.0: what it kept for each of its containers, by kehikko id. */
          kept: readKept(db, presence.id),
          /* Protocol 2.133.0: its instances, by project and space — what it kept and how its
             container is set up there, whatever kehikko shows it (`instanceState.ts`). */
          instances: readInstances(db, presence.id),
          agent: awareness(presence),
          /* Where the registration says the program lives, for the details under a
             row in the module list. Absent for a module somebody starts themselves. */
          dir: registration?.dir,
          /* Which folder and branch it is actually running from, for the
             container's header. See `source.ts`. */
          source: registration
            ? sourceSoon(presence.id, registration.url, registration.dir, presence.reached, systemProcesses, () => deps.sourcesMoved?.())
            : null,
        }
      }),
    ),
    /* The host's own door, read against the same `knows` in the same sweep.
       This is the whole of what the page needs to draw the plug on the host's
       strip with the same states a container's plug has — and it is a READ of
       a file already read; nothing here handshakes with the door or writes
       anything. See `hostDoor` in `register.ts` for the name and the port. */
    host: {
      id: own.module,
      as: own.as,
      url: own.url,
      agent: awarenessAt(own, knows),
    },
    sweep: found,
    scanned: found.unreadable !== true,
    /* The modules uninstalled on this computer and not registered again: their containers say
       "Module removed" with Reinstall (`uninstall.ts`). */
    removed: uninstalledModules(db, new Set(found.registrations.map((r) => r.id)), readAt),
    protocol: PROTOCOL,
  }
}
