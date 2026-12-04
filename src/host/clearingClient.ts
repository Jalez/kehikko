/**
 * The page's side of the person's Undo of what an agent cleared (`server/inbox/clearing.ts`,
 * `POST /host/inbox/clearing/undo`, the page's alone). The press is checked before this is called
 * (`answerInbox`: `inbox.undo` is a pressed method), and the page says so with `pressed: true`.
 */

type Done = { outcome: 'done' | 'declined'; changed: number; why: string }

/** What the Inbox door is handed (`InboxDoor.clearing`): the Undo, in the open project unless another is named. */
export const clearingDoor = (open: number | null) => ({
  undo: (key: { module: string; id: string }, project?: number) => postClearingUndo(project ?? open ?? 0, key),
})

export async function postClearingUndo(project: number, key: { module: string; id: string }): Promise<Done> {
  try {
    const response = await fetch('/host/inbox/clearing/undo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ project, module: key.module, id: key.id, pressed: true }),
    })
    const got = (await response.json().catch(() => null)) as { ok?: boolean; result?: Done; why?: unknown } | null
    if (got?.ok && got.result) return got.result
    return { outcome: 'declined', changed: 0, why: typeof got?.why === 'string' ? got.why : 'Kehikot did not answer. Nothing was changed.' }
  } catch {
    return { outcome: 'declined', changed: 0, why: 'Kehikot could not be reached. Nothing was changed.' }
  }
}
