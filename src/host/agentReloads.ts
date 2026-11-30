/**
 * Whether agents may reload a module's page: the person's rule, read and changed at the host, which
 * keeps it for this computer (`server/modules/agentReloads.ts`). Null: it could not be read or kept.
 */
const ruleIn = (said: unknown): boolean | null => {
  const reload = (said as { reload?: unknown } | null)?.reload
  return reload === 'yes' ? true : reload === 'never' || reload === 'ask' ? false : null
}

export async function fetchMayReload(module: string): Promise<boolean | null> {
  try {
    const response = await fetch(`/host/agent-reload?module=${encodeURIComponent(module)}`, { cache: 'no-store' })
    return response.ok ? ruleIn(await response.json()) : null
  } catch {
    return null
  }
}

export async function setMayReload(module: string, may: boolean): Promise<boolean | null> {
  try {
    const response = await fetch('/host/agent-reload', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ module, reload: may ? 'yes' : 'never' }),
    })
    return response.ok ? ruleIn(await response.json()) : null
  } catch {
    return null
  }
}
