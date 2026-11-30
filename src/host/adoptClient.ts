import type { InboxAdoptResult, InboxAdoptionResult } from 'kehikot-module-protocol'

import type { AdoptTask, AdoptionExtras } from '../shared/adoption.ts'

/**
 * The page's side of adopting a tracker item no epic names (protocol 2.88.0): the server's routes
 * (`server/agents/adoptRoutes.ts`), every one the page's alone. The person's press is checked before any of
 * these is called (`answerInbox`, and the dialog's own buttons).
 */

type Key = { module: string; id: string }

/** What the host says of one item's adoption: what a module is told of it, and what this page alone is. */
export type AdoptionRead = InboxAdoptionResult & AdoptionExtras

/** Where the person stands in a project: the place a conversation started for them is filed at. */
export interface StandingAt {
  epic: string | null
  parts: readonly string[]
  space?: readonly string[]
}

/**
 * How long the page waits for one of these routes. None of them waits on a module for longer than a
 * few seconds (`ANSWER_WITHIN_MS` in `server/agents/adoptTasks.ts`, `ADOPTION_LIMITS` in `server/agents/adoption.ts`),
 * and a module's page that asked through the host gives up after 12 s, so the page gives up before
 * that and says why.
 */
export const ASK_WITHIN_MS = 10_000

/** An answer, or why there was none, in words. */
type Asked<T> = { ok: true; body: T } | { ok: false; why: string }

async function asked<T>(url: string, init?: RequestInit, within = ASK_WITHIN_MS): Promise<Asked<T>> {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(within) })
    const body = (await response.json().catch(() => null)) as (T & { error?: unknown }) | null
    if (!response.ok) {
      const said = body && typeof body.error === 'string' ? body.error : `HTTP ${response.status}`
      /* A failure says its reason as the host gave it (every 5xx carries one, `server/routeFailure.ts`). */
      if (response.status >= 500) return { ok: false, why: `${said.replace(/\.$/, '')}. Nothing was changed.` }
      return { ok: false, why: `Kehikot refused it: ${said.replace(/\.$/, '')}. Nothing was changed.` }
    }
    if (body === null) return { ok: false, why: 'Kehikot answered in a shape this page does not read. Nothing was changed.' }
    return { ok: true, body }
  } catch (error) {
    const name = (error as { name?: string } | null)?.name
    return {
      ok: false,
      why:
        name === 'TimeoutError' || name === 'AbortError'
          ? `Kehikot did not answer within ${Math.round(within / 1000)} s. Nothing was changed.`
          : `Kehikot's server could not be reached (${(error as Error)?.message ?? 'no reason'}). Nothing was changed.`,
    }
  }
}

async function ask<T>(url: string, init?: RequestInit): Promise<T | null> {
  const got = await asked<T>(url, init)
  return got.ok ? got.body : null
}

const post = <T>(path: string, body: unknown) =>
  ask<T>(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

const NO_ANSWER = 'Kehikot did not answer. Nothing was changed.'

export async function fetchAfters(project: number): Promise<Map<string, { said: string; undo: boolean }>> {
  const got = await ask<{ afters?: { module: string; id: string; said: string; undo: boolean }[] }>(`/host/inbox/afters?project=${project}`)
  return new Map((got?.afters ?? []).map((one) => [`${one.module}\u0000${one.id}`, { said: one.said, undo: one.undo }]))
}

/**
 * Each item's offer as last answered, or the ask that is out for it, by project, item and kehikko.
 * An Inbox page asks again on every change of its record and every tick; the answer only changes
 * when something the page hears changes it (`forgetAdoptions`), so the rest are answered from here
 * (Jalez/kehikko#384). A failed ask is not kept.
 */
const adoptions = new Map<string, Promise<AdoptionRead>>()

/** Who hears that what an item offers may have changed: the page, which tells the Inbox modules on the kehikko. */
const forgotten = new Set<() => void>()

/** Hear each `forgetAdoptions` that tells; returns the way to stop. */
export function onAdoptionsForgotten(listener: () => void): () => void {
  forgotten.add(listener)
  return () => void forgotten.delete(listener)
}

/**
 * News that may change what an item offers: the record, the modules, an adoption or an untrack, the
 * kehikko's primary agent. Listeners are told, so an Inbox module asks again when it may differ and
 * never on a clock; `tell: false` where the news already reaches them (a change of the record).
 */
export function forgetAdoptions({ tell = true }: { tell?: boolean } = {}): void {
  adoptions.clear()
  if (tell) for (const listener of forgotten) listener()
}

/**
 * What to offer for one item; `kehikko` (its key) is the one the person is on, whose agent would do
 * the task. Kept until `forgetAdoptions`; `fresh` asks again, for a person's press.
 */
export function fetchAdoption(project: number, key: Key, kehikko: string | null = null, { fresh = false }: { fresh?: boolean } = {}): Promise<AdoptionRead> {
  const id = `${project}\u0000${key.module}\u0000${key.id}\u0000${kehikko ?? ''}`
  const kept = fresh ? undefined : adoptions.get(id)
  if (kept) return kept
  const asking: Promise<AdoptionRead> = askAdoption(project, key, kehikko).then((got) => {
    if (!got.ok && adoptions.get(id) === asking) adoptions.delete(id)
    return got.adoption
  })
  adoptions.set(id, asking)
  return asking
}

async function askAdoption(project: number, key: Key, kehikko: string | null): Promise<{ ok: boolean; adoption: AdoptionRead }> {
  const at = kehikko ? `&kehikko=${encodeURIComponent(kehikko)}` : ''
  const got = await asked<{ adoption?: AdoptionRead }>(
    `/host/inbox/adoption?project=${project}&module=${encodeURIComponent(key.module)}&id=${encodeURIComponent(key.id)}${at}`,
  )
  if (got.ok && got.body.adoption) return { ok: true, adoption: got.body.adoption }
  return {
    ok: false,
    adoption: { outcome: 'declined', why: got.ok ? NO_ANSWER : got.why, item: null, epics: [], suggested: null, conversations: [], agent: null, proposal: null },
  }
}

export async function postAdopt(
  project: number,
  key: Key,
  epic: string,
  parts: readonly string[],
  kehikko: string | null,
  task: { module: string; session: string } | null = null,
  also: readonly string[] = [],
  /** The space to adopt into, at any depth, by its path of ids (protocol 2.89.0); its first id is `epic`. */
  space: readonly string[] | null = null,
): Promise<InboxAdoptResult> {
  const got = await post<{ result?: InboxAdoptResult }>('/host/inbox/adopt', { project, ...key, epic, parts, kehikko, task, also, ...(space ? { space } : {}) })
  forgetAdoptions()
  return got?.result ?? { outcome: 'declined', said: '', brought: [], why: NO_ANSWER }
}

type Done = { outcome: 'done' | 'declined'; changed: number; why: string }

export async function postUntrack(project: number, key: Key): Promise<Done> {
  const got = await post<{ result?: Done }>('/host/inbox/untrack', { project, ...key })
  forgetAdoptions()
  return got?.result ?? { outcome: 'declined', changed: 0, why: NO_ANSWER }
}

export async function postUndo(project: number, key: Key): Promise<Done> {
  const got = await post<{ result?: Done }>('/host/inbox/undo', { project, ...key })
  forgetAdoptions()
  return got?.result ?? { outcome: 'declined', changed: 0, why: NO_ANSWER }
}

/**
 * `inbox.undo`: the person's last act on the item, taken back. `undismiss` is the page's own record of
 * the last dismissal (how many are shown again, null when the item was no part of it); else the last
 * adopt or untrack.
 */
export async function undoLast(undismiss: () => number | null, project: number, key: Key): Promise<Done> {
  const shown = undismiss()
  return shown === null ? postUndo(project, key) : { outcome: 'done', changed: shown, why: '' }
}

/**
 * Start a new session of `agent` (or, null, the kehikko's own agent) on the item, with the host's
 * short prompt (`adoptPrompt`), filed where the person stands. The answer is how far it got; every
 * failure is a `failed` task, in words.
 */
export async function postTask(project: number, key: Key, kehikko: string | null, agent: { module: string; name: string } | null = null, from: StandingAt = { epic: null, parts: [] }): Promise<AdoptTask> {
  const got = await asked<{ result?: AdoptTask }>('/host/inbox/task', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ project, ...key, kehikko, from, ...(agent ? { agent: agent.module } : {}) }),
  })
  forgetAdoptions()
  if (got.ok && got.body.result?.phase) return got.body.result
  return { module: agent?.module ?? '', name: agent?.name ?? '', phase: 'failed', view: null, why: got.ok ? NO_ANSWER : got.why, where: null }
}

export async function fetchUntracked(project: number): Promise<{ id: string; ref: string; title: string; at: number }[]> {
  return (await ask<{ untracked?: { id: string; ref: string; title: string; at: number }[] }>(`/host/inbox/untracked?project=${project}`))?.untracked ?? []
}

export async function postRetrack(project: number, id: string): Promise<boolean> {
  const got = await post<{ ok?: boolean }>('/host/inbox/retrack', { project, id })
  forgetAdoptions()
  return got?.ok === true
}

