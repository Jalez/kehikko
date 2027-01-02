import { strictlyBelow } from 'kehikot-module-protocol'

import { listCanvases, type Canvas } from '../../projects/canvases.ts'
import { kehikotLines, removeKehikko, renameKehikko, type KehikkoLine } from '../../projects/kehikotTidy.ts'
import { swapUndosOf } from '../../projects/swapSpaceKehikko.ts'
import { projectById, type Project } from '../../projects/projects.ts'
import type { Door } from '../door.ts'
import { KEHIKKO_PROPERTY } from '../params.ts'
import { kehikkoTool } from '../tool.ts'
import { missingSaid, roster } from '../words.ts'

/**
 * A project's kehikot at the door (Jalez/kehikko#731). `read_kehikot` lists them — number, key, name, containers,
 * and which spaces use each — for anyone. `edit_kehikko` renames or removes one, for Root's conversation, or a
 * parent space's conversation within its subtree; each is its logged act, an Inbox item with Take back
 * (`server/projects/kehikotTidy.ts`). Pointing several spaces at one kehikko is `edit_space` swap with `{ use }`.
 */

const SPACES_SHOWN = 12

/** A path key said for a person: Root, or its ids. */
const spaceWord = (key: string): string => (key === '' ? 'Root' : key)

export const readKehikot = kehikkoTool({
  name: 'read_kehikot',
  schema: {
    description:
      'List a project’s kehikot: each one’s number, key and name, its containers, and which spaces use it (their own, '
      + 'or inherited from the space above). A kehikko no space uses is said so. Pass project for any project this host '
      + 'knows. To point a space at one of them, a parent’s conversation uses edit_space swap with { use }; to rename or '
      + 'remove one, edit_kehikko.',
    annotations: { title: 'List kehikot', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: { project: KEHIKKO_PROPERTY.project } },
  },
  run: ({ door, canvas }) => readKehikotAt(canvas, door),
})

function projectOf(canvas: Canvas, door: Door): Project | { text: string; failed: true } {
  const project = canvas.project === null ? null : projectById(door.db, canvas.project)
  if (!project) return { text: `kehikko ${canvas.id} (${canvas.name}) is in no project. Pass project (a project’s folder, name or id).\n\n${roster(door.db)}`, failed: true }
  if (project.missing) return { text: missingSaid(project), failed: true }
  return project
}

export function kehikotText(lines: readonly KehikkoLine[]): string {
  return lines
    .map((one) => {
      const spaces = one.spaces.length
        ? `used by ${one.spaces.slice(0, SPACES_SHOWN).map(spaceWord).join(', ')}${one.spaces.length > SPACES_SHOWN ? ` and ${one.spaces.length - SPACES_SHOWN} more` : ''}`
        : 'no space uses it'
      const containers = one.containers.length ? one.containers.join(', ') : 'no containers'
      return `- ${one.id}: ${JSON.stringify(one.name)} (key ${one.key}) — ${containers}; ${spaces}`
    })
    .join('\n')
}

function readKehikotAt(canvas: Canvas, door: Door): { text: string; failed: boolean } {
  const project = projectOf(canvas, door)
  if ('failed' in project) return project
  const lines = kehikotLines(door.db, project.id, project.path)
  const unused = lines.filter((one) => one.spaces.length === 0).length
  return { text: `The kehikot of ${project.name} (${lines.length}${unused ? `, ${unused} no space uses` : ''}):\n${kehikotText(lines)}`, failed: false }
}

export const EDIT_KEHIKKO_SAYS = {
  shape: 'Nothing was changed — name the kehikko (its number, as read_kehikot prints it) and one of rename: { name } or remove: true; or kehikot (several numbers) with remove: true.',
  notParent: 'Nothing was changed — only Root’s conversation, or a parent space’s conversation within its subtree, renames or removes a kehikko. Ask the person.',
  stopped: 'Nothing was changed — the person stopped this space’s running of its sub-spaces.',
  delegated: 'Nothing was changed — a parent started this conversation. Choosing it to delegate work does not lift the layout restriction. Ask the person to make this change or use an independently opened parent conversation.',
  held: 'Nothing was changed — the person stopped the space that started this work.',
  outside: 'Nothing was changed — a space outside your subtree uses that kehikko (or none does); only Root’s conversation renames it.',
  used: (spaces: readonly string[]) => `Nothing was changed — ${spaces.slice(0, SPACES_SHOWN).map(spaceWord).join(', ')} ${spaces.length === 1 ? 'uses' : 'use'} that kehikko. Swap them to another (edit_space swap) first.`,
  notYours: 'Nothing was changed — no space uses that kehikko, and you did not swap one of your sub-spaces away from it; only Root’s conversation removes it.',
  onScreen: 'Nothing was changed — that kehikko is open on the person’s screen, so it stays.',
  unseen: 'Nothing was changed — this host cannot show the act in the person’s Inbox, so it makes none.',
  notHere: (id: number) => `Nothing was changed — ${id} is not a kehikko of this project (read_kehikot lists them).`,
} as const

/** The most kehikot one call removes. */
export const REMOVE_MAX = 64

export const editKehikko = kehikkoTool({
  name: 'edit_kehikko',
  schema: {
    description:
      'Rename or remove one of a project’s kehikot. Root’s conversation may for any kehikko; a parent space’s conversation '
      + 'renames one only every space using it is under its own, and removes one no space uses only after swapping one of '
      + 'its sub-spaces away from it (edit_space swap). kehikko (required): its number from read_kehikot. rename: { name } '
      + '(at most 60 characters). remove: true — refused while any space uses it or a page shows it; what it held '
      + '(containers, their places and state, its settings and skills) is kept. kehikot: [numbers] with remove: true removes '
      + `several (at most ${REMOVE_MAX}) in one act, each held to the same rules, none if one is refused. Every act is one item in the person’s Inbox, and `
      + 'Take back renames it back or restores what it removed.',
    annotations: { title: 'Rename or remove a kehikko', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        ...KEHIKKO_PROPERTY,
        rename: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
        remove: { type: 'boolean' },
        kehikot: { type: 'array', items: { type: 'number' }, description: 'Several kehikot to remove in one act, by their numbers from read_kehikot; with remove: true, instead of kehikko.' },
      },
      required: [],
    },
  },
  run: ({ door, canvas }, args) => editKehikkoAt(canvas, args, door),
})

/** Whether the caller may act on this kehikko, or why not. Root's conversation may on any. */
function mayAct(door: Door, project: Project, line: KehikkoLine, removing: boolean): { ok: true; parent: number } | { ok: false; why: string } {
  const here = door.here && door.here.project.id === project.id ? door.here : null
  const caller = here ? door.orchestration?.who(here) : undefined
  if (caller?.role === 'tree') return { ok: false, why: caller.held ? EDIT_KEHIKKO_SAYS.held : EDIT_KEHIKKO_SAYS.delegated }
  if (caller?.role !== 'parent') return { ok: false, why: EDIT_KEHIKKO_SAYS.notParent }
  if (!caller.on) return { ok: false, why: EDIT_KEHIKKO_SAYS.stopped }
  if (removing && line.spaces.length) return { ok: false, why: EDIT_KEHIKKO_SAYS.used(line.spaces) }
  if (caller.space.length === 0) return { ok: true, parent: caller.parent }
  const below = (key: string) => key !== '' && strictlyBelow(caller.space, key.split('/'))
  if (!removing) return line.spaces.length && line.spaces.every(below) ? { ok: true, parent: caller.parent } : { ok: false, why: EDIT_KEHIKKO_SAYS.outside }
  const swappedAway = (door.parentLog?.logged(caller.parent, 200) ?? []).some(
    (one) => one.act === 'kehikko' && one.takenBack === null && swapUndosOf(one.undo).some((swap) => swap.before === line.key && below(swap.space)),
  )
  return swappedAway ? { ok: true, parent: caller.parent } : { ok: false, why: EDIT_KEHIKKO_SAYS.notYours }
}

function editKehikkoAt(canvas: Canvas, args: Record<string, unknown>, door: Door): { text: string; failed: boolean } {
  const project = projectOf(canvas, door)
  if ('failed' in project) return project
  if (args.kehikot !== undefined && args.kehikot !== null) return removeManyAt(project, args, door)
  const rename = args.rename as { name?: unknown } | undefined
  const removing = args.remove === true
  if (typeof args.kehikko !== 'number' || (rename === undefined) === !removing || (rename !== undefined && (typeof rename !== 'object' || rename === null))) return { text: EDIT_KEHIKKO_SAYS.shape, failed: true }
  const line = kehikotLines(door.db, project.id, project.path).find((one) => one.id === canvas.id)
  if (!line) return { text: EDIT_KEHIKKO_SAYS.shape, failed: true }
  const may = mayAct(door, project, line, removing)
  if (!may.ok) return { text: may.why, failed: true }
  if (removing && onScreen(door).includes(canvas.id)) return { text: EDIT_KEHIKKO_SAYS.onScreen, failed: true }
  if (!door.parentLog) return { text: EDIT_KEHIKKO_SAYS.unseen, failed: true }
  const done = removing ? removeKehikko(door.db, canvas) : renameKehikko(door.db, canvas, rename!.name)
  if (!done.ok) return { text: `Nothing was changed — ${done.why}`, failed: true }
  door.parentLog.log(may.parent, removing ? 'kehikko-removed' : 'kehikko-name', done.said, done.undo)
  door.wake(canvas.id)
  door.spaceKehikotChanged?.()
  const left = listCanvases(door.db).filter((one) => one.project === project.id).length
  return { text: `${done.said} The person sees it in their Inbox and can take it back. ${project.name} has ${left} kehikot now.`, failed: false }
}

/** Every kehikko a page of this host has open. */
function onScreen(door: Door): number[] {
  const which = door.which()
  return door.watched ? door.watched() : which.ok ? [which.id] : []
}

/** `kehikot` with remove: several removed as one act, each held to the rules first; one refused, none removed. */
function removeManyAt(project: Project, args: Record<string, unknown>, door: Door): { text: string; failed: boolean } {
  const ids = args.kehikot
  if (args.remove !== true || args.rename !== undefined || !Array.isArray(ids) || !ids.length || ids.length > REMOVE_MAX || !ids.every((one) => Number.isInteger(one))) {
    return { text: EDIT_KEHIKKO_SAYS.shape, failed: true }
  }
  const lines = kehikotLines(door.db, project.id, project.path)
  const open = onScreen(door)
  let parent: number | null = null
  for (const id of new Set(ids as number[])) {
    const line = lines.find((one) => one.id === id)
    if (!line) return { text: EDIT_KEHIKKO_SAYS.notHere(id), failed: true }
    const may = mayAct(door, project, line, true)
    if (!may.ok) return { text: `${line.name}: ${may.why}`, failed: true }
    if (open.includes(id)) return { text: `${line.name}: ${EDIT_KEHIKKO_SAYS.onScreen}`, failed: true }
    parent = may.parent
  }
  if (!door.parentLog || parent === null) return { text: EDIT_KEHIKKO_SAYS.unseen, failed: true }
  const canvases = listCanvases(door.db)
  const removed: Record<string, unknown>[] = []
  const names: string[] = []
  const trouble: string[] = []
  for (const id of new Set(ids as number[])) {
    const canvas = canvases.find((one) => one.id === id)!
    const done = removeKehikko(door.db, canvas)
    if (done.ok) {
      removed.push(done.undo)
      names.push(canvas.name)
    } else trouble.push(`${canvas.name}: ${done.why}`)
  }
  if (!removed.length) return { text: `Nothing was changed — ${trouble.join(' ')}`, failed: true }
  door.parentLog.log(parent, 'kehikko-removed', `Removed ${removed.length} kehikot: ${names.join(', ')}`, { many: removed })
  door.wake(0)
  door.spaceKehikotChanged?.()
  const left = listCanvases(door.db).filter((one) => one.project === project.id).length
  return {
    text: `Removed ${removed.length} kehikot: ${names.join(', ')}; what each held is kept. ${trouble.length ? `Not removed: ${trouble.join(' ')} ` : ''}The person sees it in their Inbox as one item, and Take back restores them all. ${project.name} has ${left} kehikot now.`,
    failed: false,
  }
}
