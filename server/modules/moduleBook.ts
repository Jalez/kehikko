import { look, type Presence } from './discover.ts'
import { readRegistrations, type Registration } from './registrations.ts'

/** At most this often per module: a module asking undeclared in a loop costs one manifest read every few seconds, no more. */
const REREAD_MS = 5000

/** A registration's port, or null when its address names none. */
export function portOfUrl(url: string): number | null {
  try {
    const port = new URL(url).port
    return port ? Number(port) : null
  } catch {
    return null
  }
}

/**
 * What this host holds in memory of the registered modules, as the last sweep read them (`survey.ts`
 * writes it, every part of the host reads it). Rebuilt on every sweep rather than accumulated: a
 * registration somebody deleted must stop being callable and startable.
 */
export class ModuleBook {
  /**
   * Who may currently call. A `Map`, and the reason is the protocol package's.
   *
   * A module id is a string that arrived from somebody else's program, and
   * `constructor`, `toString` and `prototype` all match `MODULE_ID` — they are
   * ordinary lowercase letters and no rule about the shape of a name can exclude
   * them. On a plain object, `callers['constructor']` answers with a function:
   * truthy, so an unregistered module would pass the check and the lie would
   * surface somewhere else entirely. A Map has no prototype to fall through.
   */
  readonly callers = new Map<string, string>()

  /**
   * The last sweep's registrations, kept so a Start can find a module's directory.
   *
   * Rebuilt on every sweep rather than accumulated, for the same reason `callers`
   * is: a registration somebody deleted must stop being startable, and a map that
   * only ever grew would keep offering to run a program whose registration is
   * gone.
   */
  readonly registered = new Map<string, Registration>()

  /** Each module's presence from the last sweep, for the names and versions the picker shows. */
  readonly lastPresences = new Map<string, Presence>()

  /** Every module id the registry held at the last sweep, or null when it could not be read. See `sweep`. */
  lastRegistry: ReadonlySet<string> | null = null

  /** What each module's manifest asks for (`declares.uses`), as a sweep last read it. No call can write it. */
  readonly lastDeclared = new Map<string, readonly string[]>()

  /** When each module's manifest was last read again outside a sweep (`reread`). */
  private readonly rereadAt = new Map<string, number>()

  /** Concurrent questions wait for the same reading before each checks its own grant. */
  private readonly reading = new Map<string, Promise<boolean>>()

  /** Whether this module's manifest asks for the capability: what every method is held to. See `Grants`. */
  readonly declared = (module: string, capability: string): boolean => this.lastDeclared.get(module)?.includes(capability) === true

  /** The ports the registrations name: not handed to a module started on any port. */
  readonly namedPorts = (): Set<number> => {
    const ports = new Set<number>()
    for (const registration of this.registered.values()) {
      const port = portOfUrl(registration.url)
      if (port !== null) ports.add(port)
    }
    return ports
  }

  /** A module's registration: the last sweep's, else the disk's. */
  readonly registrationOf = async (id: string) => this.registered.get(id) ?? (await readRegistrations()).registrations.find((r) => r.id === id) ?? null

  /**
   * Read one module's manifest now, for a question about to be refused on the last sweep's reading of it:
   * a module that has just (re)started asks at once, before the next sweep has read what it declares,
   * and was told its manifest "does not ask for" a capability it names. True when what it declares changed.
   */
  readonly reread = async (module: string): Promise<boolean> => {
    const pending = this.reading.get(module)
    if (pending) return pending
    const now = Date.now()
    if (now - (this.rereadAt.get(module) ?? 0) < REREAD_MS) return false
    this.rereadAt.set(module, now)
    const reading = this.refreshDeclarations(module).finally(() => this.reading.delete(module))
    this.reading.set(module, reading)
    return reading
  }

  private async refreshDeclarations(module: string): Promise<boolean> {
    const registration = (await readRegistrations()).registrations.find((r) => r.id === module)
    if (!registration) return false
    const presence = await look(registration).catch(() => null)
    if (!presence?.module || presence.refused) return false
    const was = this.lastDeclared.get(module)
    const uses = presence.module.declares.uses
    this.lastDeclared.set(module, uses)
    return !was || was.length !== uses.length || was.some((one, at) => one !== uses[at])
  }
}
