import { LIMITS, type TrafficWorker } from 'kehikot-module-protocol'

import { idOfHost } from '../../src/shared/moduleAddress.ts'
import { nameFromId } from '../../src/shared/skills.ts'
import { anonymousBudget, budgetRows, type githubAccount } from '../git/githubAccount.ts'
import type { githubGateway } from '../git/github.ts'
import { PeerLookup, type FrontDeps, type Root } from '../base/callers.ts'
import { trafficDoor, type ReceivedFrom, type TrafficRecord } from '../base/traffic.ts'
import { ListenerTable, ProcessSampler } from '../base/trafficProcesses.ts'
import type { Nursery } from './launch.ts'
import { portOfUrl, type ModuleBook } from './moduleBook.ts'

/** A conversation's place as a person reads it in a caller's name: "Wide · methods". */
export function placeSaid(here: { canvas: { name: string } | null; key: string | null; epic: string | null }): string | null {
  return [here.canvas?.name ?? here.key, here.epic].filter(Boolean).join(' · ').slice(0, LIMITS.TRAFFIC_CALLER) || null
}

/** The most the first request on an unnamed connection waits for its process to be found. */
export const HOLD_MS = 250

/** How long a row of what was received waits for its caller's process to be found before it is filed without it. */
export const FIND_MS = 3000

export interface TrafficWiringDeps {
  /** The record of traffic (`traffic.ts`). */
  traffic: TrafficRecord
  /** The port this host's API listens on. */
  port: number
  /** The desktop shell's front, when it holds the public port (`server/base/front.ts`). */
  front?: FrontDeps | null
  /** This host's own page's origins. */
  pageOrigins: readonly string[]
  book: Pick<ModuleBook, 'callers' | 'registered'>
  /** The modules this host started, and the version processes (`Nursery` in `launch.ts`). */
  nursery: Nursery
  versionNursery: Nursery
  /** A module's name as the host knows it (`catalog.ts`). */
  knownName: (id: string) => string | null | undefined
  account: Pick<ReturnType<typeof githubAccount>, 'account' | 'gitlabAccount' | 'watch'>
  github: Pick<ReturnType<typeof githubGateway>, 'stats'>
  /** The modules run as Workers in the module host, as `traffic.read` says them (protocol 2.180.0). */
  workers?: () => TrafficWorker[]
}

/**
 * Who calls this host and what it calls, as the record of traffic reads it: the sampler of
 * connections nobody reported, the caller lookup, and the door `traffic.read`/`traffic.note` answer.
 */
export function trafficWiring(deps: TrafficWiringDeps) {
  const { traffic, nursery, versionNursery, account, github } = deps
  const { callers, registered } = deps.book

  const { portListeners, sampler } = samplePorts(deps, startedRoots)

  /** Each module this host started, by the pid it started it as: the leader of the module's own process group. */
  function startedRoots(): Root[] {
    const roots: Root[] = []
    for (const id of nursery.ids) {
      /* A Worker's pid is the module host's, a root once under its own id: never one module's. */
      const pid = nursery.shares(id) ? null : nursery.pidOf(id)
      if (pid) roots.push({ module: id, pid, group: true })
    }
    for (const key of versionNursery.ids) {
      const pid = versionNursery.pidOf(key)
      if (pid) roots.push({ module: key.split('@')[0]!, pid, group: true })
    }
    return roots
  }

  /*
   * Who sent each request this host receives, by the process at the other end of its connection
   * (`callers.ts`): looked up once the route has answered and named nobody, filed after.
   */
  const peers = new PeerLookup({
    port: deps.port,
    ...(deps.front ? { front: deps.front } : {}),
    listeners: () => portListeners.read(),
    started: startedRoots,
    unstarted: () => {
      const held = new Set(startedRoots().map((root) => root.module))
      const out: Array<{ module: string; port: number }> = []
      for (const one of registered.values()) {
        const port = one.url && !held.has(one.id) ? portOfUrl(one.url) : null
        if (port !== null) out.push({ module: one.id, port })
      }
      return out
    },
  })

  /** What the record of what this host receives needs to know about this host: its page, the modules' pages, their names. */
  const receivedFrom: ReceivedFrom = {
    pageOrigins: deps.pageOrigins,
    moduleAt: (origin) => {
      /* A frame on its stable address names its module in its name. */
      try {
        const framed = idOfHost(new URL(origin).host)
        if (framed) return framed
      } catch {
        /* Not an address. */
      }
      for (const [id, url] of callers) {
        try {
          if (new URL(url).origin === origin) return id
        } catch {
          /* Not an address; not this one. */
        }
      }
      return null
    },
    nameOf: (id) => deps.knownName(id) ?? nameFromId(id),
  }

  /** The record of traffic, as `traffic.read` and `traffic.note` answer it. */
  const trafficReading = trafficDoor({
    record: traffic,
    budgets: () => budgetRows(account.account(), anonymousBudget(github.stats())),
    limits: () => ({
      github: { account: account.account(), anonymous: anonymousBudget(github.stats()) },
      ...(account.gitlabAccount() ? { gitlab: { account: account.gitlabAccount() } } : {}),
    }),
    read: () => account.watch(),
    processes: (wanted) => (wanted ? sampler.want() : sampler.last),
    ...(deps.workers ? { workers: deps.workers } : {}),
  })

  return { portListeners, sampler, startedRoots, peers, receivedFrom, trafficReading }
}

function samplePorts(deps: TrafficWiringDeps, startedRoots: () => Root[]) {
  const { traffic, book: { registered } } = deps
  /** Which process listens on which port, read once for a while and shared by the sampler and the caller lookup. */
  const portListeners = new ListenerTable()

  /*
   * Connections nobody reported, on this host's processes and each module's
   * process group, looked at only while a reader asks (`trafficProcesses.ts`).
   */
  const sampler = new ProcessSampler({
    record: traffic,
    roots: async () => {
      const roots: Root[] = startedRoots()
      /* A module somebody started by hand: the process listening on its registered port, and what is under it. */
      const held = new Set(roots.map((root) => root.module))
      const unheld = [...registered.values()].filter((one) => !held.has(one.id) && one.url)
      if (unheld.length) {
        const listening = await portListeners.read()
        for (const one of unheld) {
          const port = portOfUrl(one.url!)
          const pid = port === null ? undefined : listening.get(port)
          if (pid && pid !== process.pid) roots.push({ module: one.id, pid, group: false })
        }
      }
      return roots
    },
  })
  return { portListeners, sampler }
}
