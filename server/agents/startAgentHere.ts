import { START_SAYS } from '../../src/shared/serviceCalls.ts'

/**
 * Why a parent space's start (`start_in_space`) cannot run on the kehikko of the space it names, or null when it can
 * (#704). One space has one kehikko, and the work starts on the sub-space's own: when no agent module is on it, the
 * start would wait in the parent's queue and fail once a limit freed. So it is refused at once, before anything is
 * queued, naming the space, its kehikko and its number, and what to do: add an agent module there with place_modules
 * (or have the person do it), then start again. The same words at Root and at every depth.
 */
export function startAgentRefusal(
  /* What `taskAgentOn` picked (`TaskAgentPicked`), by the fields read here: this file is re-exported from `taskAgent.ts`. */
  picked: { agent: unknown; choose: readonly { name: string }[]; placed: boolean; kehikko?: string | null } | null,
  at: { id: number; name: string } | null,
  space: readonly string[],
): string | null {
  if (picked?.agent && picked.placed) return null
  /* Agents are on it, and none of them is its primary: the person chooses (`chooseSaid`). */
  if (picked?.placed) return START_SAYS.unpicked(picked)
  const where = space.length ? `space ${space.join('/')}` : 'the root space'
  if (!at) return `${where} has no kehikko to start work on. Nothing was started.`
  return (
    `No agent module is on kehikko ${at.name} (number ${at.id}), the kehikko of ${where}, so no work can start there. `
    + `Add one with place_modules { kehikko: ${at.id}, modules: [an agent module's id] }, or ask the person to, then start it again. Nothing was started or queued.`
  )
}
