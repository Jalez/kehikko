import { randomBytes } from 'node:crypto'

import { optionBindingSchema, type OptionBinding, PRESS_PASS, PRESS_PASS_MS, PRESS_PASS_PATH, type PressPassResult } from 'kehikot-module-protocol'

import { json, moduleIn, routes, type RouteTable } from '../base/routes.ts'

/**
 * A person's press, proven (protocol 2.170.0, Jalez/kehikko#779). When the person presses a module's run item with
 * their own click, this host's page asks here for a one-time pass (`POST PRESS_PASS_PATH`, the page's alone) and sends
 * it with the press (`press.pass`). Whoever the module hands it to asks back (`GET PRESS_PASS_PATH?pass=`): `person:
 * true` once, within `PRESS_PASS_MS`, with the module and item it was minted for. An agent's `press_item` never gets
 * one: the page mints only on the person's own press, and no MCP tool reaches the route that mints.
 *
 * As strong as this host's page-only rule (`PAGE_ONLY` in `guard.ts`): a program that forges the page's `Origin` is
 * what the launch secret (#603) is for. In memory: passes die with the process.
 */

interface Kept {
  module: string
  item: string
  binding?: OptionBinding
  until: number
}

export class PressPasses {
  #kept = new Map<string, Kept>()
  constructor(
    private readonly now: () => number = () => Date.now(),
    private readonly mint: () => string = () => randomBytes(24).toString('base64url'),
  ) {}

  /** A new pass for the person's press of one module's item. */
  issue(module: string, item: string, binding?: OptionBinding): string {
    this.#sweep()
    const pass = this.mint()
    this.#kept.set(pass, { module, item, binding, until: this.now() + PRESS_PASS_MS })
    return pass
  }

  /** Whether `pass` is one this host minted and still good: spent by being asked, whatever the answer. */
  take(pass: string | null): PressPassResult {
    this.#sweep()
    if (typeof pass !== 'string' || !PRESS_PASS.test(pass)) return { person: false }
    const kept = this.#kept.get(pass)
    if (!kept) return { person: false }
    this.#kept.delete(pass)
    return kept.until >= this.now() ? { person: true, module: kept.module, item: kept.item, ...kept.binding } : { person: false }
  }

  #sweep(): void {
    const now = this.now()
    for (const [pass, kept] of this.#kept) if (kept.until < now) this.#kept.delete(pass)
    /* Bounded: an old pass nobody asked about goes first. */
    while (this.#kept.size > 256) this.#kept.delete(this.#kept.keys().next().value!)
  }
}

/** Mint on the page's own press; vouch for a caller with the launch key or session. */
export const PRESS_PASS_ROUTES = {
  mint: { method: 'POST', path: PRESS_PASS_PATH, pageOnly: true },
  vouch: { method: 'GET', path: PRESS_PASS_PATH },
} as const satisfies RouteTable

export function pressPassDesk(passes: PressPasses) {
  return routes(PRESS_PASS_ROUTES, {
    mint: async (request) => {
      const body = (await request.json().catch(() => null)) as { module?: unknown; item?: unknown; binding?: unknown } | null
      const module = moduleIn(body?.module)
      const item = typeof body?.item === 'string' && body.item.length > 0 && body.item.length <= 64 ? body.item : null
      if (!module || !item) return json({ error: 'Say which module and item were pressed.' }, 400)
      const binding = optionBindingSchema.optional().safeParse(body?.binding)
      if (!binding.success) return json({ error: 'Invalid option action.' }, 400)
      return json({ pass: passes.issue(module, item, binding.data) })
    },
    vouch: (_request, url) => json(passes.take(url.searchParams.get('pass'))),
  })
}
