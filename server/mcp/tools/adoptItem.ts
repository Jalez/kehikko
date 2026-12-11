import { spaceSaid } from 'kehikot-module-protocol'

import { refsHeldAt, spaceArgOf, spaceNamed } from '../../../src/shared/spaceAddress.ts'

import type { Canvas } from '../../projects/canvases.ts'
import { projectById } from '../../projects/projects.ts'
import { spaceTree } from '../../projects/spaces.ts'
import type { Door } from '../door.ts'
import { KEHIKKO_PROPERTY } from '../params.ts'
import { kehikkoTool } from '../tool.ts'

/**
 * Adopting the tracker items no space names, at the door: what the host's `/kehikko-spaces` skill
 * (`skills/kehikko-spaces/SKILL.md`) reads and does, in any agent conversation of any agent module.
 *
 *  - `read_unadopted`: the list, newest first, each with the space the host would suggest and why.
 *  - `adopt_item`: one item into a space at any depth (the ref filed through `editEpicRef`, the conversations
 *    that confidently worked on it brought along by the modules that keep them), or not tracked. Written
 *    through the same acts as the person's own (`server/agents/adoption.ts`), so the item's line in the Inbox
 *    says what was done and its Undo, the person's, takes it back.
 *
 * The host starts no conversation to adopt and draws no dialog for it: an agent adopts when the person asks.
 */

/** The project a kehikko stands in, or why there is none. */
function projectOf(door: Door, canvas: Canvas): { id: number; name: string; path: string } | { why: string } {
  if (canvas.project === null) return { why: `kehikko ${canvas.id} (${canvas.name}) is in no project. Pass project (a project’s folder, name or id) to act on any project this host knows.` }
  const project = projectById(door.db, canvas.project)
  if (!project || project.missing) return { why: 'That project’s folder is not there now.' }
  return { id: project.id, name: project.name, path: project.path }
}

export const readUnadopted = kehikkoTool({
  name: 'read_unadopted',
  schema: {
    description:
      'The tracker items (issues, merge requests, pull requests) of a kehikko’s project that no space holds yet — '
      + 'what the Inbox lists under "Not in any space" — newest first: each one’s ref, title, repository, link, '
      + 'branch and author, and the space Kehikot would suggest with why (sure only when exactly one space '
      + 'matches). Place each with adopt_item; the tree of spaces, with each space’s path of ids, is in '
      + 'read_canvas. Read-only.',
    annotations: { title: 'Items no space holds', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: { ...KEHIKKO_PROPERTY }, required: [] },
  },
  run({ door, canvas }) {
    if (!door.adoption) return { text: 'This host does not adopt tracker items into spaces.', failed: true }
    const project = projectOf(door, canvas)
    if ('why' in project) return { text: project.why, failed: true }
    return { text: unadoptedText(project, door.adoption.unadopted(project.id)), failed: false }
  },
})

/** The list in words, one line an item. */
export function unadoptedText(project: { name: string; path: string }, items: ReturnType<NonNullable<Door['adoption']>['unadopted']>): string {
  if (!items.length) return `No tracker item of ${project.name} (${project.path}) is waiting to be adopted: every one a space holds is in it, and nothing else is tracked.`
  const lines = items.map((one) => {
    const where = one.host && one.repo ? ` in ${one.host}/${one.repo}` : ''
    const facts = [one.url, one.branch ? `branch ${one.branch}` : '', one.author ? `by ${one.author}` : ''].filter(Boolean).join(' · ')
    const suggested = one.suggested ? ` — suggested: ${one.suggested.epic} (${one.suggested.why}${one.suggested.sure ? '; the only match' : '; one of several matches'})` : ''
    return `- ${one.ref}${where}: “${one.title}”${facts ? ` · ${facts}` : ''}${suggested}`
  })
  return [
    `${items.length} tracker ${items.length === 1 ? 'item' : 'items'} of ${project.name} (${project.path}) no space holds, newest first:`,
    ...lines,
    '',
    'Place each with adopt_item { ref, space: its path of ids from read_canvas }, or adopt_item { ref, track: false } when the person says not to track it.',
  ].join('\n')
}

export const adoptItem = kehikkoTool({
  name: 'adopt_item',
  schema: {
    description:
      'Adopt ONE tracker item no space holds (read_unadopted lists them): file it in a space of the kehikko’s '
      + 'project, at any depth, by the space’s path of ids from read_canvas (e.g. ["auth", "login"]). The '
      + 'conversations that confidently worked on it (created it, pushed its branch, worked on that branch) and '
      + 'are filed nowhere come along by themselves; name others in conversations (their session ids) to bring '
      + 'them too. One filed under another place is never moved. An item already placed by adoption moves to another '
      + 'space with move: true (e.g. down into a sub-space made after it was placed); its conversations stay where they are. Or, only when the person said so, track: false: '
      + 'Kehikot tells nothing more about the item. Each is said on the item’s line in the person’s Inbox, with '
      + 'an Undo that is theirs. Ask the person before placing an item you are not sure of; a space that does not '
      + 'exist yet is made with edit_space first, when the person agrees. Never write .kehikot files by hand.',
    inputSchema: {
      type: 'object',
      properties: {
        ...KEHIKKO_PROPERTY,
        ref: { type: 'string', description: 'The item’s ref, exactly as read_unadopted prints it.' },
        space: { type: ['array', 'string'], items: { type: 'string' }, description: 'The space’s path of ids from the top (["auth", "login"] or "auth/login"), or one id when it names one space, as read_canvas prints it. Root holds no items of its own.' },
        move: { type: 'boolean', description: 'true: the item is already in a space by adoption, and moves to space. Leave out to adopt an item no space holds.' },
        conversations: { type: 'array', items: { type: 'string' }, description: 'Session ids of other conversations that worked on it, to bring along. Optional.' },
        track: { type: 'boolean', description: 'false: do not adopt, and tell nothing more about this item (only when the person said so). Leave out to adopt.' },
      },
      required: ['ref'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  run: ({ door, canvas }, args) => adoptAt(door, canvas, args),
})

/** `adopt_item`: one item into a space, or not tracked. */
export async function adoptAt(door: Door, canvas: Canvas, args: Record<string, unknown>): Promise<{ text: string; failed: boolean }> {
  if (!door.adoption) return { text: 'This host does not adopt tracker items into spaces.', failed: true }
  const project = projectOf(door, canvas)
  if ('why' in project) return { text: project.why, failed: true }
  const ref = typeof args.ref === 'string' && args.ref.length <= 400 ? args.ref.trim() : ''
  if (!ref) return { text: 'adopt_item needs ref: the item’s ref, exactly as read_unadopted prints it.', failed: true }
  const id = door.adoption.idOf(project.id, ref)
  if (args.move !== undefined && args.move !== true) return { text: 'move takes true (move an item already placed by adoption), or is left out to adopt one.', failed: true }
  if (args.move === true) return moveAt(door, project, id, ref, args)
  if (!id || !door.adoption.unadopted(project.id).some((one) => one.id === id)) {
    return { text: `${ref} is not waiting to be adopted in ${project.name}: read_unadopted lists the items that are, spelled as adopt_item takes them. One already in a space moves with move: true.`, failed: true }
  }
  if (args.track !== undefined && args.track !== false) return { text: 'track takes false (do not track this item), or is left out to adopt it.', failed: true }
  if (args.track === false) {
    if (args.space !== undefined) return { text: 'Name a space to adopt it, or track: false not to track it: not both.', failed: true }
    const out = door.adoption.untrack(project.id, id)
    return out.outcome === 'done' ? { text: `Not tracked: ${ref}. Kehikot tells nothing more about it here; the person can undo it on its line in the Inbox.`, failed: false } : { text: out.why, failed: true }
  }
  const at = spaceOfItem(project, args)
  if (!at.ok) return { text: at.why, failed: true }
  const { ids, path, held } = at
  const said: unknown[] | null = args.conversations === undefined ? [] : Array.isArray(args.conversations) ? args.conversations : null
  if (said === null || said.length > 20 || !said.every((one) => typeof one === 'string' && one.length > 0 && one.length <= 128)) return { text: 'conversations is a list of at most 20 session ids.', failed: true }
  const out = await door.adoption.adopt(project.id, id, held.epic, held.parts, canvas.key, said as string[], ids)
  if (out.outcome !== 'adopted') return { text: out.why || `${ref} was not adopted.`, failed: true }
  return { text: `${ref} is in ${spaceSaid(path)} now. ${out.said}. The person can undo it on its line in the Inbox.`, failed: false }
}

/**
 * The space an item goes to, by the tree (`spaceAddress.ts`): the `space` argument as every tool reads it, and where
 * the tree keeps refs filed there — the space's holding key, so a space moved under another parent is reached by its
 * path as read_canvas shows it (#701). Root holds no refs of its own.
 */
function spaceOfItem(project: { name: string; path: string }, args: Record<string, unknown>) {
  const asked = spaceArgOf(args)
  if (!asked) return { ok: false as const, why: 'adopt_item needs space: the path of ids of a space, from the top, as read_canvas prints it (the project itself holds no refs).' }
  const tree = spaceTree(project.path)
  const found = spaceNamed(tree, asked)
  if (!found.ok) return { ok: false as const, why: `${found.why} read_canvas lists the tree of spaces with each one’s path of ids; make a new one with edit_space when the person agrees.` }
  const held = refsHeldAt(tree, found.ids)
  if (!held) return { ok: false as const, why: `Root, ${project.name} itself, holds no items of its own: name the space under it that the item belongs to.` }
  return { ok: true as const, ids: found.ids, path: found.path, held }
}

/** `adopt_item` with move: an item an adopt placed, moved to another space (#703), said on its line with an Undo. */
function moveAt(door: Door, project: { id: number; name: string; path: string }, id: string | null, ref: string, args: Record<string, unknown>): { text: string; failed: boolean } {
  if (!door.adoption?.move) return { text: 'This host does not move adopted items.', failed: true }
  if (!id) return { text: `${ref} names no tracker item Kehikot holds in ${project.name}.`, failed: true }
  if (args.track !== undefined || args.conversations !== undefined) return { text: 'move takes ref and space only: the conversations brought with it stay where they are.', failed: true }
  const at = spaceOfItem(project, args)
  if (!at.ok) return { text: at.why, failed: true }
  const where = spaceSaid(at.path)
  const out = door.adoption.move(project.id, id, at.held.epic, at.held.parts, where)
  if (out.outcome !== 'adopted') return { text: out.why || `${ref} was not moved.`, failed: true }
  return { text: `${ref} is in ${where} now. ${out.said}. Its conversations stay where they are filed. The person can undo it on its line in the Inbox.`, failed: false }
}
