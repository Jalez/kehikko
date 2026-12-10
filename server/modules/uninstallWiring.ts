import { AgentUninstalls, type AgentUninstallDeps } from './agentUninstalls.ts'
import type { RetiredOfferDeps } from './retired.ts'
import type { Processes } from './takeover.ts'
import type { UninstallOutcome } from './uninstall.ts'
import { stopAnswerer, type Answering } from './whoAnswers.ts'

export { UNINSTALLS_MODULE } from './agentUninstalls.ts'
export { refusedStop } from './whoAnswers.ts'

/**
 * How the server wires #693's uninstalls: the retired offer's Stop of one confirmed process, and the agent's
 * `uninstall_module` desk. Kept here so the server passes what it holds and nothing more.
 */

/**
 * The retired offer's refusals: whether a module answered is what the last sweep saw (no look of its own,
 * no timer), and Stop is the one pid the person confirmed, checked again against the registration.
 */
export function retiredStops(
  seen: (id: string) => boolean | null,
  registrationOf: (id: string) => Answering | undefined,
  os: Processes,
): Required<Pick<RetiredOfferDeps, 'answers' | 'stopProcess' | 'log'>> {
  return {
    answers: seen,
    stopProcess: (id, pid) => stopAnswerer(registrationOf(id) ?? { url: '' }, pid, os),
    log: (line) => console.log(line),
  }
}

type Begun = { ok: true } | { ok: false; why: string; status?: number }

export interface AgentUninstallsWiring extends Omit<AgentUninstallDeps, 'registered' | 'uninstall' | 'install'> {
  registrations(): Promise<{ registrations: readonly { id: string }[] }>
  nameOf(id: string): string
  uninstalling: { uninstall(id: string, options: { by?: string }): Promise<UninstallOutcome> }
  /** The official list's install, and the person's own list's, tried when the official one does not know it. */
  official(id: string): Promise<Begun>
  own(id: string): Promise<Begun>
}

/** `uninstall_module`: the same Uninstall on the person's quoted word, marked in their Inbox with Reinstall. */
export function agentUninstallsDesk(wiring: AgentUninstallsWiring): AgentUninstalls {
  const { registrations, nameOf, uninstalling, official, own, ...deps } = wiring
  return new AgentUninstalls({
    ...deps,
    registered: async () => (await registrations()).registrations.map((one) => ({ id: one.id, name: nameOf(one.id) })),
    uninstall: (id, by) => uninstalling.uninstall(id, { by }),
    install: async (id) => {
      const begun = await official(id)
      return begun.ok || begun.status !== 404 ? begun : own(id)
    },
  })
}
