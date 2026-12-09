import { LIMITS, epicPartsOf, spaceAt, spaceSaid } from 'kehikot-module-protocol'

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
      + 'them too. One filed under another place is never moved. Or, only when the person said so, track: false: '
      + 'Kehikot tells nothing more about the item. Each is said on the item’s line in the person’s Inbox, with '
      + 'an Undo that is theirs. Ask the person before placing an item you are not sure of; a space that does not '
      + 'exist yet is made with edit_space first, when the person agrees. Never write .kehikot files by hand.',
    inputSchema: {
      type: 'object',
      properties: {
        ...KEHIKKO_PROPERTY,
        ref: { type: 'string', description: 'The item’s ref, exactly as read_unadopted prints it.' },
        space: { type: 'array', items: { type: 'string' }, description: 'The space’s path of ids from the top, as read_canvas prints it.' },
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
  if (!id || !door.adoption.unadopted(project.id).some((one) => one.id === id)) {
    return { text: `${ref} is not waiting to be adopted in ${project.name}: read_unadopted lists the items that are, spelled as adopt_item takes them.`, failed: true }
  }
  if (args.track !== undefined && args.track !== false) return { text: 'track takes false (do not track this item), or is left out to adopt it.', failed: true }
  if (args.track === false) {
    if (args.space !== undefined) return { text: 'Name a space to adopt it, or track: false not to track it: not both.', failed: true }
    const out = door.adoption.untrack(project.id, id)
    return out.outcome === 'done' ? { text: `Not tracked: ${ref}. Kehikot tells nothing more about it here; the person can undo it on its line in the Inbox.`, failed: false } : { text: out.why, failed: true }
  }
  const ids = Array.isArray(args.space) && args.space.every((one) => typeof one === 'string') ? (args.space as string[]) : null
  if (!ids || !ids.length || ids.length > LIMITS.SPACE_DEPTH) return { text: 'adopt_item needs space: the path of ids of a space, from the top, as read_canvas prints it (the project itself holds no refs).', failed: true }
  const path = spaceAt(spaceTree(project.path), ids)
  if (!path) return { text: `${project.name} has no space ${ids.join(' › ')}. read_canvas lists the tree of spaces with each one’s path of ids; make a new one with edit_space when the person agrees.`, failed: true }
  const said: unknown[] | null = args.conversations === undefined ? [] : Array.isArray(args.conversations) ? args.conversations : null
  if (said === null || said.length > 20 || !said.every((one) => typeof one === 'string' && one.length > 0 && one.length <= 128)) return { text: 'conversations is a list of at most 20 session ids.', failed: true }
  const out = await door.adoption.adopt(project.id, id, ids[0]!, epicPartsOf(ids).parts, canvas.key, said as string[], ids.length > 1 ? ids : null)
  if (out.outcome !== 'adopted') return { text: out.why || `${ref} was not adopted.`, failed: true }
  return { text: `${ref} is in ${spaceSaid(path)} now. ${out.said}. The person can undo it on its line in the Inbox.`, failed: false }
}
