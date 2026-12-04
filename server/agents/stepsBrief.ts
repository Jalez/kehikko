import { AGENT_TASK_CALL_BRIEF_MAX, HOST_CALLER, LIMITS, SERVICE_CALLER_HEADER, SERVICE_PASS_HEADER, type ServiceProvider } from 'kehikot-module-protocol'
import { mintServerPass } from 'kehikot-module-protocol/serve'
import { z } from 'zod'

/**
 * `steps.brief` (map design §3, host E): what a module that publishes a plan says an agent asked to do one of its
 * steps is told — a title and a brief built from the plan alone. Its descriptor is `{ brief: '/api/brief' }`, a route
 * on the module's origin that takes `POST { project, epic, step }` and answers `{ title, brief }`. Only the host
 * calls it (`vouchHost`: the host's caller header and a server pass the module asks the host about), so no page,
 * agent or other module can have it produce a start.
 *
 * The protocol does not name this service yet: a manifest carries an unknown service's descriptor as it came, and
 * this file reads it with its own schema until the protocol does. The brief is asked ONLY of the module that
 * publishes the step's plan — never another — so what a space's own orchestrating starts on is the plan's own words.
 */

export const STEPS_BRIEF = 'steps.brief'

/** The descriptor: one route on the module's origin. */
export const stepsBriefDescriptor = z.object({ brief: z.string().regex(/^\/[A-Za-z0-9/_.-]{0,200}$/) })

/** The module's answer. */
export const stepsBriefResult = z.object({
  title: z.string().trim().min(1).max(LIMITS.TITLE),
  brief: z.string().trim().min(1).max(AGENT_TASK_CALL_BRIEF_MAX),
})

/** How long a module is given to say a brief. */
const BRIEF_ANSWER_MS = 5000

export const BRIEF_SAYS = {
  none: (plan: string) => `${plan} gives no brief for its steps here (it does not provide steps.brief), so Kehikot starts none of them by itself. Start it yourself.`,
  silent: (plan: string) => `${plan} did not say the step’s brief, so it was not started. It is tried again at the next look.`,
} as const

export interface BriefDeps {
  providers(service: string, root: string): ServiceProvider[]
  originOf(module: string): Promise<string | null>
  fetch?: typeof fetch
}

/** The title and brief of one step, from the module that keeps its plan, asked as the host; or why not, in words. */
export async function askBrief(
  deps: BriefDeps,
  ask: { root: string; epic: string; step: { module: string; id: string }; plan: string },
): Promise<{ ok: true; title: string; brief: string } | { ok: false; why: string; none?: true }> {
  const provider = deps.providers(STEPS_BRIEF, ask.root).find((one) => one.module === ask.step.module)
  const descriptor = provider ? stepsBriefDescriptor.safeParse(provider.descriptor) : null
  if (!descriptor?.success) return { ok: false, why: BRIEF_SAYS.none(ask.plan), none: true }
  const origin = await deps.originOf(ask.step.module).catch(() => null)
  if (!origin) return { ok: false, why: BRIEF_SAYS.silent(ask.plan) }
  const control = new AbortController()
  const timer = setTimeout(() => control.abort(), BRIEF_ANSWER_MS)
  try {
    const response = await (deps.fetch ?? fetch)(`${new URL(origin).origin}${descriptor.data.brief}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', [SERVICE_CALLER_HEADER]: HOST_CALLER, [SERVICE_PASS_HEADER]: mintServerPass() },
      body: JSON.stringify({ project: ask.root, epic: ask.epic, step: ask.step.id }),
      redirect: 'error',
      signal: control.signal,
    })
    const read = response.ok ? stepsBriefResult.safeParse(await response.json().catch(() => null)) : null
    return read?.success ? { ok: true, title: read.data.title, brief: read.data.brief } : { ok: false, why: BRIEF_SAYS.silent(ask.plan) }
  } catch {
    return { ok: false, why: BRIEF_SAYS.silent(ask.plan) }
  } finally {
    clearTimeout(timer)
  }
}
