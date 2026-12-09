/**
 * The words and pure rules of a space's lifecycle beyond Finish (`src/shared/checkoutCare.ts`): Delete as a restorable
 * mark, Delete permanently, the preview of what is filed under a space, Move to…, and a space an agent finished.
 * Shared by the page, the server and the door. Pure.
 */

/** The host's own Inbox list a space an agent finished is said in, with Reopen (`server/projects/checkoutCare.ts`). */
export const SPACES_INBOX_MODULE = 'kehikko.spaces'

/** The id of the Inbox line of a space an agent finished: its row. */
export const finishedLineId = (row: number): string => `finished:${row}`
export const FINISHED_LINE = /^finished:([1-9]\d{0,14})$/

export const FINISHED_CHOICES = { reopen: 'Reopen', keep: 'Keep it finished' } as const

/** One kind of thing filed under a space, counted. */
export interface PreviewKind {
  kind: 'spaces' | 'tracker items' | 'steps' | 'documents' | 'conversations' | 'worktrees'
  count: number
}

/** What is filed under a space and its sub-spaces, as the host's data and the modules say it. */
export interface SpacePreview {
  name: string
  kinds: PreviewKind[]
  /** The modules that keep their own files in the project and cannot be asked to drop a space's: they keep them. */
  keeping: string[]
  /**
   * Protocol 2.136.0, a project on the tree: what each module filed in the space's folder and the folders under it
   * (files), which a permanent delete removes with the folder. Absent or empty: nothing there.
   */
  inFolder?: { name: string; files: number }[]
}

const one = (kind: PreviewKind['kind'], count: number): string => {
  const singular: Record<PreviewKind['kind'], string> = {
    spaces: 'space under it',
    'tracker items': 'tracker item',
    steps: 'step',
    documents: 'document',
    conversations: 'conversation',
    worktrees: 'worktree',
  }
  const plural: Record<PreviewKind['kind'], string> = {
    spaces: 'spaces under it',
    'tracker items': 'tracker items',
    steps: 'steps',
    documents: 'documents',
    conversations: 'conversations',
    worktrees: 'worktrees',
  }
  return `${count} ${count === 1 ? singular[kind] : plural[kind]}`
}

/** "2 spaces under it, 5 tracker items and 1 worktree", or "nothing". */
export function filedSaid(kinds: readonly PreviewKind[]): string {
  const said = kinds.filter((kind) => kind.count > 0).map((kind) => one(kind.kind, kind.count))
  if (!said.length) return 'nothing the host keeps'
  return said.length === 1 ? said[0]! : `${said.slice(0, -1).join(', ')} and ${said.at(-1)}`
}

const keepingSaid = (keeping: readonly string[]): string =>
  keeping.length ? ` ${keeping.join(', ')} ${keeping.length === 1 ? 'keeps its' : 'keep their'} own files for it, which Kehikot cannot ask ${keeping.length === 1 ? 'it' : 'them'} to drop.` : ''

const folderSaid = (preview: SpacePreview, goes: boolean): string => {
  const list = (preview.inFolder ?? []).filter((one) => one.files > 0)
  if (!list.length) return ''
  const said = list.map((one) => `${one.name} ${one.files} file${one.files === 1 ? '' : 's'}`).join(', ')
  return goes ? ` Its folder goes with it: ${said}.` : ` In its folder: ${said}.`
}

/** The first press of "Delete space…" (and `edit_space remove` without confirm): what is filed under it, and that it is restorable. */
export function deletePreviewSaid(preview: SpacePreview): string {
  return `Filed under ${preview.name}: ${filedSaid(preview.kinds)}.${folderSaid(preview, false)}${keepingSaid(preview.keeping)} Deleting it moves it under Deleted with all of that kept; one press restores it.`
}

/** The first press of "Delete permanently…": what goes for good, and what modules keep. */
export function purgePreviewSaid(preview: SpacePreview): string {
  return `Deleting ${preview.name} permanently takes it out for good with ${filedSaid(preview.kinds)} filed under it.${folderSaid(preview, true)}${keepingSaid(preview.keeping)} Press again to delete it permanently.`
}

/**
 * The destinations "Move to…" offers a space: Root and every space not the space itself or under it, nor the one it is
 * already in (a move there changes nothing). Paths of ids, Root as `[]`, in the tree's order. Pure.
 */
export function moveTargets(tree: readonly { id: string; name: string; children: readonly unknown[] }[], path: readonly string[]): { ids: string[]; names: string[] }[] {
  const key = path.join('/')
  const parent = path.slice(0, -1).join('/')
  const out: { ids: string[]; names: string[] }[] = []
  if (path.length > 1) out.push({ ids: [], names: [] })
  const walk = (nodes: readonly { id: string; name: string; children: readonly unknown[] }[], ids: string[], names: string[]): void => {
    for (const node of nodes) {
      const here = [...ids, node.id]
      const at = here.join('/')
      if (at === key) continue
      const named = [...names, node.name || node.id]
      if (at !== parent) out.push({ ids: here, names: named })
      walk(node.children as { id: string; name: string; children: readonly unknown[] }[], here, named)
    }
  }
  walk(tree, [], [])
  return out
}

/** Whether a conversation in `caller` (Root: `[]`) may finish `target`: its own space or one under it. Pure. */
export const mayFinish = (caller: readonly string[], target: readonly string[]): boolean =>
  target.length > 0 && caller.length <= target.length && caller.every((id, at) => target[at] === id)
