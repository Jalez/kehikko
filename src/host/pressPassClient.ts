import { type OptionBinding, PRESS_PASS_PATH } from 'kehikot-module-protocol'

/**
 * A one-time pass for the person's own press of a module's run (protocol 2.170.0, `server/page/pressPasses.ts`), asked
 * by this page alone. Null when the host would not mint one: the press goes without it, as from an older host.
 */
export async function mintPressPass(module: string, item: string, binding?: OptionBinding): Promise<string | null> {
  try {
    const response = await fetch(PRESS_PASS_PATH, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ module, item, binding }), cache: 'no-store' })
    if (!response.ok) return null
    const body = (await response.json()) as { pass?: unknown }
    return typeof body.pass === 'string' ? body.pass : null
  } catch {
    return null
  }
}
