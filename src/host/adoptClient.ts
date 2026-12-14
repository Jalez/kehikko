/**
 * The page's side of adopting a tracker item no space names (protocol 2.88.0): the server's routes
 * (`server/agents/adoptRoutes.ts`), every one the page's alone. The person's press is checked before any of
 * these is called (`answerInbox`). Adopting itself is the `/kehikko-spaces` skill's, in an agent conversation.
 */

import type { InboxBatchResult } from 'kehikot-module-protocol'

type Key = { module: string; id: string }

/** Where the person stands in a project: the place a conversation started for them is filed at. */
export interface StandingAt {
  epic: string | null
  parts: readonly string[]
  space?: readonly string[]
}

/** The place a conversation started for the person is filed at: the space open, by epic and parts and its path. */
export function standingAt(about: { epic: string | null; parts: readonly string[] }, space: { path: readonly { id: string }[] } | null): StandingAt {
  return { epic: about.epic, parts: about.parts, ...(space ? { space: space.path.map((one) => one.id) } : {}) }
}

/**
 * How long the page waits for one of these routes. None of them waits on a module for longer than a
 * few seconds (`ADOPTION_LIMITS` in `server/agents/adoption.ts`),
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
  if (tell) for (const listener of forgotten) listener()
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

/** Protocol 2.172.0: several refs as one act (`server/inbox/batches.ts`), on a module page's call made on the person's press. */
export async function postAdoptMany(project: number, params: { refs: readonly string[]; epic: string; parts: readonly string[] }): Promise<InboxBatchResult> {
  const got = await post<{ result?: InboxBatchResult; error?: string }>('/host/inbox/adopt-many', { project, refs: params.refs, epic: params.epic, parts: params.parts })
  forgetAdoptions()
  return got?.result ?? { outcome: 'declined', changed: 0, act: null, said: '', left: [], why: got?.error ?? NO_ANSWER }
}

export async function postUntrackMany(project: number, refs: readonly string[]): Promise<InboxBatchResult> {
  const got = await post<{ result?: InboxBatchResult; error?: string }>('/host/inbox/untrack-many', { project, refs })
  forgetAdoptions()
  return got?.result ?? { outcome: 'declined', changed: 0, act: null, said: '', left: [], why: got?.error ?? NO_ANSWER }
}

export async function postBatchUndo(project: number, id: string): Promise<Done> {
  const got = await post<{ result?: Done; error?: string }>('/host/inbox/batch/undo', { project, id })
  forgetAdoptions()
  return got?.result ?? { outcome: 'declined', changed: 0, why: got?.error ?? NO_ANSWER }
}

/** The Inbox door's batch acts for the open project (`InboxDoor.batches`), or another named by the call. */
export function batchesDoor(projectId: number | null) {
  return {
    adoptMany: (params: { refs: readonly string[]; epic: string; parts: readonly string[] }, inProject?: number) => postAdoptMany(inProject ?? projectId ?? 0, params),
    untrackMany: (refs: readonly string[], inProject?: number) => postUntrackMany(inProject ?? projectId ?? 0, refs),
    undo: (id: string, inProject?: number) => postBatchUndo(inProject ?? projectId ?? 0, id),
  }
}

export async function fetchUntracked(project: number): Promise<{ id: string; ref: string; title: string; at: number }[]> {
  return (await ask<{ untracked?: { id: string; ref: string; title: string; at: number }[] }>(`/host/inbox/untracked?project=${project}`))?.untracked ?? []
}

export async function postRetrack(project: number, id: string): Promise<boolean> {
  const got = await post<{ ok?: boolean }>('/host/inbox/retrack', { project, id })
  forgetAdoptions()
  return got?.ok === true
}
