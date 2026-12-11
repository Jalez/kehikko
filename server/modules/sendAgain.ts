import type { ModuleRoute } from '../../src/shared/moduleAddress.ts'

/**
 * One more send for an agent's call whose module was found gone when it was sent (Jalez/kehikko#770).
 *
 * The host decides an idle stop from what every module said a moment earlier; a call can arrive in between and be
 * sent to the process that is going. When nothing took the connection, nothing of the call was sent, so it is safe to
 * send once more: the module is woken as at its door (`wake`), the call is held while it starts (`ride`) and is sent to
 * the new process. A send that failed after the connection was taken (reset mid-answer) may have reached the module and
 * is never sent again: a tool call must not run twice.
 */

/** What `ModuleProxy` hands over: its wake, its hold, its cache, its sender and how it writes headers both ways. */
export interface Again {
  wake(id: string): Promise<{ ok: true } | { ok: false; why: string } | null> | { ok: true } | { ok: false; why: string } | null
  ride(request: Request, route: ModuleRoute): Promise<{ ok: true; real: URL } | { ok: false }>
  forget(id: string): void
  send(url: string, init: RequestInit & { connectMs?: number }): Promise<Response>
  forward(request: Request, route: ModuleRoute, real: URL): Headers
  back(answer: Headers, route: ModuleRoute, real: URL): Headers
}

/** Whether a send failed because nothing took the connection (so nothing of the request was sent), as Bun and Node say it. */
export function refusedConnect(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown; cause?: { code?: unknown } } | null
  const code = String(e?.code ?? e?.cause?.code ?? '')
  return code === 'ECONNREFUSED' || code === 'ConnectionRefused' || /Unable to connect|ECONNREFUSED|ConnectionRefused/.test(String(e?.message ?? ''))
}

/** Woken, held and sent once more; null when it did not come back or the send failed again (the caller then refuses). */
export async function sendAgain(again: Again, request: Request, route: ModuleRoute, init: RequestInit & { duplex?: 'half'; decompress?: boolean }): Promise<Response | null> {
  const woke = (await again.wake(route.id)) ?? null
  if (woke && !woke.ok) return null
  const reached = await again.ride(request, route)
  if (!reached.ok) return null
  try {
    const url = new URL(request.url)
    const answer = await again.send(`${reached.real.origin}${route.path}${url.search}`, { ...init, headers: again.forward(request, route, reached.real), connectMs: 3_000 })
    const body = answer.status === 204 || answer.status === 304 || init.method === 'HEAD' ? null : answer.body
    return new Response(body, { status: answer.status, statusText: answer.statusText, headers: again.back(answer.headers, route, reached.real) })
  } catch {
    again.forget(route.id)
    return null
  }
}
