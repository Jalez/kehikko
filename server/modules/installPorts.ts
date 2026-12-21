import type { Official } from './official.ts'
import { splitRemote } from '../trackers/sources.ts'
import { isReservedId, reservedSaid } from '../../src/shared/hostIds.ts'

/**
 * What can be installed: an entry on the official list, or one of the
 * person's own. The repository, the directory and the port all come from
 * here — from a list on this side — and never from a request.
 */
export interface Installable extends Official {
  /** The host the repository is on: `github.com` when not given, which is every official entry. */
  host?: string
  /** One of the person's own (`myModules.ts`): vouched for by them alone. */
  mine?: boolean
}

/** Modules sit ten ports apart, and a new one never goes below this. The protocol's `create` uses the same grid. */
const PORT_STEP = 10
const PORT_FLOOR = 7960

/**
 * Where the person's own modules are put: from here up, on the same grid. Every
 * official first port is below it, and the official list grows upward from
 * 7820 ten at a time, so a personal module is never registered where an
 * official one would be (and `minePort` skips an official port even so).
 */
export const MINE_PORT_FLOOR = 9000

/** The listed port, or the next free place on the grid when a registered module already has it. */
export function portFor(entry: Official, taken: readonly number[]): number {
  if (!taken.includes(entry.port)) return entry.port
  let port = Math.max(PORT_FLOOR, ...taken.map((one) => Math.floor(one / PORT_STEP) * PORT_STEP + PORT_STEP))
  while (taken.includes(port)) port += PORT_STEP
  return port
}

/** The first place on the grid from `MINE_PORT_FLOOR` up that is in none of `avoid`: registered ports, official first ports, the person's other modules. */
export function minePort(avoid: readonly number[]): number {
  let port = MINE_PORT_FLOOR
  while (avoid.includes(port)) port += PORT_STEP
  return port
}

/** Where a personal module is registered: its own port unless something has it or the official list names it. */
export function portForMine(entry: Official, taken: readonly number[], official: readonly number[]): number {
  if (!taken.includes(entry.port) && !official.includes(entry.port) && entry.port >= MINE_PORT_FLOOR) return entry.port
  return minePort([...taken, ...official])
}

/** The host an entry's repository is on. */
export const hostOf = (entry: Pick<Installable, 'host'>): string => entry.host ?? 'github.com'

/** How a repository is named to a person: `owner/repo` on GitHub, `host/group/repo` anywhere else. */
export function repoSaid(entry: Pick<Installable, 'host' | 'repo'>): string {
  const host = hostOf(entry)
  return host === 'github.com' ? entry.repo : `${host}/${entry.repo}`
}

/** The repository a remote URL names, said as `repoSaid` says one; null for what is not a repository. */
export function remoteSaid(remote: string): string | null {
  const found = splitRemote(remote)
  return found ? repoSaid({ host: found.host.replace(/:\d+$/, ''), repo: found.repo }) : null
}

/** Why an entry's id cannot be installed under: the host keeps it, or it is registered already. Null when it can. */
export function idTaken(entry: Installable, registered: readonly { id: string }[]): string | null {
  if (isReservedId(entry.id)) return reservedSaid(entry.id)
  return registered.some((one) => one.id === entry.id) ? `${entry.name} is already registered on this computer.` : null
}
