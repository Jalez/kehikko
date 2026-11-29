import { z } from 'zod'

/**
 * The page's side of the official module list: what is on it, installing one
 * that is not on this machine, and proposing a module for it. See
 * `server/modules/official.ts`, `server/modules/installs.ts` and `server/modules/proposals.ts`.
 * Refusals arrive as the server's sentence.
 */

const installingSchema = z.union([
  z.object({ state: z.literal('installing'), step: z.enum(['cloning', 'installing', 'preparing', 'registering']) }),
  z.object({ state: z.literal('failed'), why: z.string() }),
])

const moduleSchema = z.object({
  id: z.string(),
  name: z.string(),
  repo: z.string(),
  summary: z.string(),
  tags: z.array(z.string()),
  /* The list's icon for the module (protocol 2.14.0 key); absent from an older host and an entry without one. */
  icon: z.string().nullish().catch(undefined),
  /* What the module is to the host: `inbox` shows the person's Inbox (`server/modules/official.ts`). */
  role: z.string().nullish().catch(undefined),
  installed: z.boolean(),
  install: installingSchema.optional(),
  /* The entry asks for a newer protocol package than this host has. */
  newer: z.object({ protocol: z.string(), has: z.string(), app: z.string().optional() }).optional(),
  /* Installed from another repository than the list now names: that repository. */
  from: z.string().optional(),
  /* One of the person's own ("My modules"): the host its repository is on, and that it is theirs. */
  host: z.string().optional(),
  mine: z.boolean().optional(),
})

/* How current the list is: when it was last read from where it is published
   (null when only the one the app came with is in use), and whether the last
   ask failed. Absent from a host that only has the list it was built with. */
const standingSchema = z.object({ fetched: z.string().nullable(), stale: z.boolean(), off: z.boolean().optional(), repo: z.string().optional() })
export type ListStanding = z.infer<typeof standingSchema>

export type Installing = z.infer<typeof installingSchema>
export type OfficialModule = z.infer<typeof moduleSchema>
export { moduleSchema }

export async function fetchOfficial(signal?: AbortSignal): Promise<{ modules: OfficialModule[]; standing: ListStanding | null }> {
  const response = await fetch('/host/official', { signal, cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  const read = z.object({ modules: z.array(moduleSchema), list: standingSchema.optional() }).parse(await response.json())
  return { modules: read.modules, standing: read.list ?? null }
}

/**
 * The one sentence under the module list when the official list is not the
 * current one; null when there is nothing to say. Three cases: the machine
 * switched asking off; asking failed with an earlier answer kept (say how
 * old); asking failed and there is none.
 */
export function staleLine(standing: ListStanding | null, now: number = Date.now()): string | null {
  if (!standing) return null
  const from = standing.repo ? ` It comes from ${standing.repo.replace(/^https?:\/\//, '')}.` : ''
  if (standing.off) {
    return `The official module list is switched off on this machine, so only the modules this app came with are shown. Nothing to do.${from}`
  }
  if (!standing.stale) return null
  if (!standing.fetched) {
    return `The official module list could not be reached, so only the modules this app came with are shown. Check the connection; it is asked again when this opens.${from}`
  }
  const read = new Date(standing.fetched).getTime()
  const age = Number.isNaN(read) ? 'earlier' : ageOf(now - read)
  return `The official module list could not be refreshed, so the one read ${age} is shown. Check the connection; it is asked again when this opens.${from}`
}

function ageOf(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'} ago`
  return `${Math.round(hours / 24)} days ago`
}

/** What the Uninstall confirmation shows: what goes, the person's own folder, and the projects with saved data. */
const uninstallPreviewSchema = z.object({
  id: z.string(),
  name: z.string(),
  own: z.string().optional(),
  bytes: z.number().catch(0),
  projects: z.array(z.object({ id: z.number(), name: z.string(), path: z.string(), bytes: z.number().catch(0) })).catch([]),
  cleanUp: z.boolean().catch(false),
})
export type UninstallPreview = z.infer<typeof uninstallPreviewSchema>

export async function uninstallPreview(id: string): Promise<UninstallPreview> {
  const response = await fetch(`/host/uninstall?module=${encodeURIComponent(id)}`, { cache: 'no-store' })
  if (!response.ok) throw new Error(await reason(response))
  return uninstallPreviewSchema.parse(await response.json())
}

const uninstalledSchema = z.object({ said: z.string() })

/**
 * Take a module off this computer: stopped, everything Kehikot put here for it removed, its own
 * clean-up run. Data in projects only when `projects`. Answers the summary in words.
 */
export async function uninstallModule(id: string, projects = false): Promise<string> {
  const response = await fetch('/host/uninstall', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ module: id, projects }),
  })
  if (!response.ok) throw new Error(await reason(response))
  return uninstalledSchema.parse(await response.json()).said
}

/**
 * Install a module that was uninstalled here again, from the list it came from: the official list,
 * else the person's own (`/host/mine/install`). It returns at once; the registry says when it is back.
 */
export async function reinstallModule(id: string): Promise<void> {
  const official = await post('/host/official/install', id)
  if (official.ok) return
  const why = await reason(official)
  if (official.status !== 404) throw new Error(why)
  const mine = await post('/host/mine/install', id)
  if (!mine.ok) throw new Error(mine.status === 404 ? why : await reason(mine))
}

/** Start installing one official module. It returns at once; the list says how it is going. */
export async function installOfficial(id: string): Promise<void> {
  const response = await post('/host/official/install', id)
  if (!response.ok) throw new Error(await reason(response))
}

const proposalSchema = z.object({ url: z.string(), number: z.number(), existing: z.boolean() })
export type Proposal = z.infer<typeof proposalSchema>

/** File a proposal for a registered module, or be handed the one already open. */
export async function proposeModule(id: string): Promise<Proposal> {
  const response = await post('/host/official/propose', id)
  if (!response.ok) throw new Error(await reason(response))
  return proposalSchema.parse(await response.json())
}

function post(path: string, module: string): Promise<Response> {
  return fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ module }) })
}

async function reason(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null
  if (body && typeof body.error === 'string') return body.error
  return `Kehikot answered with error ${response.status}`
}
