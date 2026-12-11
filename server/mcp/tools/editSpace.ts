import { LIMITS, methodParams, spaceAt, spaceSaid, summaryRefusal } from 'kehikot-module-protocol'

import { editIn } from '../../../src/shared/parts.ts'
import { readSubject, setSubject, spaceOfSubject, type Canvas } from '../../projects/canvases.ts'
import { spaceEditOfParts } from '../../projects/partsAsSpaces.ts'
import { keep } from '../../projects/kehikot.ts'
import { projectById } from '../../projects/projects.ts'
import { editSpaces, spaceEditIn, spaceTree } from '../../projects/spaces.ts'
import { sessionIdOf } from '../../messages/agentMessages.ts'
import { giveSpaceKehikko, kehikkoChoiceIn, kehikkoPlanOf, type KehikkoPlan } from '../../projects/newSpaceKehikko.ts'
import { MAX_TEXT, textIn } from '../bounds.ts'
import type { Door } from '../door.ts'
import { KEHIKKO_PROPERTY } from '../params.ts'
import { kehikkoTool } from '../tool.ts'
import { projectIn } from '../where.ts'
import { missingSaid, roster, spacesText } from '../words.ts'
import { chainAskIn, chainAskRefusal, placeInChain } from '../chainWords.ts'
import { editAskRefusal } from './editSpaceAsk.ts'
import { deletePreviewSaid } from '../../../src/shared/spaceLifecycle.ts'
import { SECTIONS_PROPERTY, SECTIONS_SAID, createSectionRefusal, editSectionsAt, placeCreated } from './editSections.ts'
import { PARENTS_PROPERTIES, PARENTS_SAID, parentsDone } from './editParents.ts'
import { homeEdit, spaceEditPath } from '../../projects/spaceParents.ts'
import { DESCRIBE_PROPERTY, SUMMARY_PROPERTY, SUMMARY_SAID, describeSpaceAt } from './describeSpace.ts'

/** Said in edit_space's description: create a sub-space for substantial work no sub-space fits, and start it there (the protocol's `delegateLine`). */
export const DELEGATE_CREATE =
  `Delegate: when substantial work fits none of your space’s sub-spaces, create one for it here (a short name for what it is for and a summary of what it provides in at most ${LIMITS.SPACE_SUMMARY_WORDS} words, under your space) and start the work there with start_in_space, rather than doing it yourself.`

/** `why` beside follows / precedes: the reason kept on each link they make, as link_spaces takes it (`chainAskIn`). */
const CHAIN_WHY = {
  type: 'string',
  description: `Why it waits for the sibling it follows or comes before, in one line of at most ${LIMITS.SPACE_LINK_WHY} characters (what it needs from it). Kept on the link and shown wherever the link is drawn. Only with follows or precedes.`,
}

export const editSpace = kehikkoTool({
  name: 'edit_space',
  schema: {
    description:
      'Make ONE edit to the tree of spaces of the project a kehikko is standing in: create a space, rename one, '
      + 'describe one, move one, or remove one — at any depth. This is the tool for spaces; create_epic and set_parts are older '
      + 'names for the same edits at the top two levels. A space can hold spaces to any depth. One space has one '
      + 'kehikko: create chooses the new space’s with kehikko — { use } one of the project’s kehikot (key, exact name or '
      + 'id), { from: { project?, kehikko }, take?, name? } a new one made from another (as create_kehikko with from), or '
      + '{ name? } a new empty one; left out, a new empty kehikko named as the space. Only the person swaps a space’s '
      + 'kehikko later (offer them a jump instead). A space is named by its path of ids from the top, e.g. ["auth", "login", '
      + '"errors"], which read_canvas prints (epic and part are the older names of a top-level space and its '
      + 'direct sub-spaces, with the same ids). create: { parent: [] for a top-level space or the path of the space to '
      + 'make it in, name, summary, after?, kehikko? }. rename: { path, name }. describe: { path, summary }. move: { path, after?, parent? } — after: the id it '
      + 'goes right after among its siblings, null for first; parent puts it under another space at any depth, [] for '
      + 'the top level — a top-level space can go under another space and a deep one to the top, and everything filed '
      + 'under it (refs, steps, documents, what modules keep for it, its kehikko) goes with it. A move is refused into itself or a '
      + 'space under it, beside a sibling with the same id, or deeper than the tree allows. remove: { path, confirm } — '
      + 'deletes the space by MARKING it deleted: it leaves the tree and the picker and goes under Deleted with its id, '
      + 'everything filed under it and its kehikko kept, and the person restores it with one press; only the person '
      + 'deletes a space permanently. Without confirm: true the answer only lists what is filed under it and its '
      + 'sub-spaces, counted per kind; ask the person first. It never changes which space '
      + 'somebody is looking at. The live conversations of the spaces an edit changes (moved, renamed, their sub-spaces '
      + 'changed) are told in one line each when you call reorganization_complete, or when your turn ends. Pass project '
      + 'to edit the spaces of any project this host knows, with no page open; never write .kehikot/host/spaces.json or '
      + '.kehikot/host/epics/*.json by hand. Sub-spaces work best as an ordered chain to done: create and move take '
      + 'follows (the id of the sibling it comes after) and precedes (the one it comes before), each a blocks link the '
      + 'person keeps or takes back, and why (what it needs from that sibling, shown on the link); a sub-space linked to no sibling is said so, with where it would fit (never forced). '
      + `${SUMMARY_SAID} `
      + `${SECTIONS_SAID} `
      + `${PARENTS_SAID} `
      + DELEGATE_CREATE,
    inputSchema: {
      type: 'object',
      properties: {
        ...KEHIKKO_PROPERTY,
        create: {
          type: 'object',
          properties: {
            parent: { type: 'array', items: { type: 'string' } },
            name: { type: 'string' },
            summary: SUMMARY_PROPERTY,
            after: { type: ['string', 'null'] },
            follows: { type: 'string', description: 'Its place in the parent’s chain to done: the id of the sibling it comes after (a blocks link, the person keeps or takes it back). Also puts it right after that sibling unless after says where.' },
            precedes: { type: 'string', description: 'The id of the sibling it comes before in the parent’s chain (a blocks link).' },
            why: CHAIN_WHY,
            section: { type: 'string', description: 'The id of the parent’s section the new space goes in (see sections).' },
            kehikko: {
              type: 'object',
              description: 'The new space’s one kehikko. { use }: a kehikko of this project. { from: { project?, kehikko }, take?, name? }: a new one made from another. { name? }: a new empty one. Left out: a new empty kehikko named as the space.',
              properties: {
                use: { type: ['string', 'number'] },
                from: { type: 'object', properties: { project: { type: 'string' }, kehikko: { type: ['string', 'number'] } }, required: ['kehikko'] },
                take: { type: 'object', properties: { general: { type: 'boolean' }, skills: { type: 'boolean' }, agents: { type: 'boolean' } } },
                name: { type: 'string' },
              },
            },
          },
          required: ['name', 'summary'],
        },
        rename: { type: 'object', properties: { path: { type: 'array', items: { type: 'string' } }, name: { type: 'string' } }, required: ['path', 'name'] },
        describe: DESCRIBE_PROPERTY,
        move: {
          type: 'object',
          properties: {
            path: { type: 'array', items: { type: 'string' } },
            after: { type: ['string', 'null'] },
            parent: { type: 'array', items: { type: 'string' } },
            follows: { type: 'string', description: 'Link it after this sibling in the parent’s chain (and put it beside it unless after says where).' },
            precedes: { type: 'string', description: 'Link it before this sibling in the parent’s chain.' },
            why: CHAIN_WHY,
          },
          required: ['path'],
        },
        remove: { type: 'object', properties: { path: { type: 'array', items: { type: 'string' } }, confirm: { type: 'boolean' } }, required: ['path'] },
        sections: SECTIONS_PROPERTY,
        ...PARENTS_PROPERTIES,
      },
      required: [],
    },
  },
  run: ({ door, canvas }, args) => editSpaceInChain(canvas, args, door),
})

export const reorganizationComplete = kehikkoTool({
  name: 'reorganization_complete',
  schema: {
    description:
      'Say that a reorganization of the tree of spaces you made with edit_space is complete. The live conversations of '
      + 'every space your edits changed — moved, renamed, a space above it moved or renamed, its sub-spaces changed, or '
      + 'removed — are then told, ONE line each, what changed for their space and that my_place gives its parent, '
      + 'siblings, sub-spaces and links. A reorder among siblings tells nobody, and you are not told your own edits. '
      + 'summary: one optional line saying why, quoted in each note. Until you call this, your edits are held; if you '
      + 'forget, they are told when your turn ends. The answer says who was told. Pass project when the edits were in '
      + 'another project.',
    annotations: { title: 'A reorganization of spaces is complete', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        ...KEHIKKO_PROPERTY,
        summary: { type: 'string', description: 'Optional: one line on why the spaces were reorganized, at most 200 characters.' },
      },
      required: [],
    },
  },
  run: ({ door, canvas }, args) => reorganizationCompleteAt(canvas, args, door),
})

/** The conversation an edit of the tree is the doing of (`module\nsession`), or null when Kehikot keeps no session of it: told at once. */
export function organizerOf(door: Pick<Door, 'here'>): string | null {
  const here = door.here
  if (!here || here.via !== 'token' || !here.module || !here.token) return null
  return `${here.module}\n${sessionIdOf(here.conversation, here.token)}`
}

function reorganizationCompleteAt(canvas: Canvas, args: Record<string, unknown>, door: Door): { text: string; failed: boolean } {
  const project = canvas.project === null ? null : projectById(door.db, canvas.project)
  if (!project) return { text: `kehikko ${canvas.id} (${canvas.name}) is in no project. Pass project (a project’s folder, name or id): the one whose spaces you reorganized.`, failed: true }
  const summary = args.summary === undefined || args.summary === null ? null : textIn(args.summary)
  if (summary === null && args.summary !== undefined && args.summary !== null) return { text: 'summary, when given, is one line of text.', failed: true }
  const organizer = organizerOf(door)
  if (!door.reorganizations || !organizer) {
    return { text: 'Nothing was held to tell: this call did not say which conversation it is (no place token on the door’s URL, or passed as placeToken), so the spaces its edits changed were told at once, folded into one note per conversation a minute. Pass placeToken with edit_space to have them held for you, and never told to you, until reorganization_complete.', failed: false }
  }
  const { told } = door.reorganizations.complete(project.id, organizer, summary ?? null)
  if (!told.length) return { text: `Done. Nobody was told: no live conversation is in a space your edits in ${project.name} changed (or nothing was held).`, failed: false }
  return { text: `Done. Told ${told.length} conversation${told.length === 1 ? '' : 's'}: ${told.map((one) => `${one.module} ${one.session} (${one.space})`).join('; ')}.`, failed: false }
}

export const createEpicTool = kehikkoTool({
  name: 'create_epic',
  schema: {
    description:
      'Create a top-level space in the project a kehikko is standing in (older name: an epic). The same edit as '
      + 'edit_space with create: { parent: [], name, summary }, which is preferred: the same writer, and the same answer — the new '
      + 'space gets its one kehikko (a new empty one named as the space) and the spaces it changed are told the same way. '
      + 'The id is derived from the title (lowercase, dashes) unless you give one as slug. The person sees the space appear '
      + 'in their picker at once. It does NOT open the space on the kehikko: which space somebody is looking at is theirs '
      + 'to change, so if you want them to look at it, say so to them. An id that is already a top-level space here is '
      + 'refused, never overwritten. Pass project to make it in any project this host knows; never write the file by hand.',
    inputSchema: {
      type: 'object',
      properties: {
        ...KEHIKKO_PROPERTY,
        title: {
          type: 'string',
          description: 'What the space is called: one line, at most 200 characters.',
        },
        summary: SUMMARY_PROPERTY,
        slug: {
          type: 'string',
          description:
            'The top-level space’s id (older name: its slug), if not the one derived from the title: lowercase letters, digits and '
            + 'dashes, at most 80, starting with a letter or a digit. This is its identity — every module keys '
            + 'its own material by it — and it cannot be changed afterwards, so choose it as a name and not a '
            + 'sentence.',
        },
      },
      required: ['title', 'summary'],
    },
  },
  run: ({ door, canvas }, args) => createEpicAt(canvas, args, door),
})

export const setParts = kehikkoTool({
  name: 'set_parts',
  schema: {
    description:
      'Make ONE edit to the direct sub-spaces of a top-level space (older name: the parts of an epic) in the '
      + 'project a kehikko is standing in: add one, rename one, move one, or remove one. The same edit as edit_space, '
      + 'which is preferred: it does the same at any depth, by path. A sub-space is named here by the id of its top-level '
      + 'space (older name: epic) and its own id, wherever it now sits, and the edit is made by edit_space’s writer and '
      + 'answered as edit_space answers: the whole tree as it then stands. Name exactly one of add, rename, move, remove. The id of a new '
      + 'sub-space is made from its name and never changes: rename changes the name only, move the order among its '
      + 'siblings only. remove marks it deleted, as edit_space does: it leaves the tree and goes under Deleted, everything '
      + 'filed under it kept, restored with one press; without confirm: true the answer only says what is filed under it, '
      + 'so ask the person first. It does not pick or unpick one: what somebody is looking at is theirs. read_canvas '
      + 'prints the ids. Pass project to edit any project this host knows; never edit the file by hand.',
    inputSchema: {
      type: 'object',
      properties: {
        ...KEHIKKO_PROPERTY,
        epic: {
          type: 'string',
          description: 'Older name, still accepted: the top-level space’s id (an epic’s slug). Leave it out for the top-level space this conversation or the project is in, which read_canvas prints.',
        },
        add: {
          type: 'object',
          description: 'A new sub-space. after: the id it goes right after; null for first; left out for last.',
          properties: { name: { type: 'string' }, summary: SUMMARY_PROPERTY, after: { type: ['string', 'null'] } },
          required: ['name', 'summary'],
        },
        rename: {
          type: 'object',
          description: 'Another name for the sub-space with this id. Its id and its place stay.',
          properties: { id: { type: 'string' }, name: { type: 'string' } },
          required: ['id', 'name'],
        },
        move: {
          type: 'object',
          description: 'Put the sub-space with this id right after another: after is that id, null for first, left out for last.',
          properties: { id: { type: 'string' }, after: { type: ['string', 'null'] } },
          required: ['id'],
        },
        remove: {
          type: 'object',
          description: 'Delete the sub-space with this id: marked deleted, restored with one press. Without confirm: true, only what would go is said.',
          properties: { id: { type: 'string' }, confirm: { type: 'boolean' } },
          required: ['id'],
        },
      },
      required: [],
    },
    annotations: {
      title: 'Edit a space’s sub-spaces',
      /* It writes the project's spaces. */
      readOnlyHint: false,
      /* One tool, four edits, and a hint cannot vary by argument: `remove`
         marks a space deleted and `rename` writes over a name, so the tool as
         a whole is not additive-only and says so. What it cannot do is
         lose anybody's material — a removed sub-space is restored with one
         press, and what modules filed under it stays theirs. */
      destructiveHint: true,
      /* `add` twice is two parts. */
      idempotentHint: false,
      /* A file in the project, on this machine. */
      openWorldHint: false,
    },
  },
  run: ({ door, canvas }, args) => setPartsAt(canvas, args, door),
})

/** What renaming the root space answers: it is called Root, and that is not renamed. */
export const ROOT_RENAME_SAYS = 'nothing was changed — the root space, Root, is the project’s own space and is not renamed.'

/**
 * `edit_space` with a space's place in its parent's chain (Jalez/kehikko#579): `follows` / `precedes` on a create or a
 * move are checked against the siblings BEFORE anything changes, put the space right after the sibling it follows in the
 * tree (unless `after` says where), and, once the edit is made, are linked through the links' one writer
 * (`placeInChain`). Whatever was asked, a created or moved space still linked to no sibling is said so, with where it
 * would fit. The same at Root and at every depth.
 */
async function editSpaceInChain(canvas: Canvas, args: Record<string, unknown>, door: Door): Promise<{ text: string; failed: boolean }> {
  const unread = editAskRefusal(args)
  if (unread) return { text: unread, failed: true }
  const kind = args.create !== undefined && args.create !== null ? 'create' : args.move !== undefined && args.move !== null ? 'move' : null
  const body = kind ? (args[kind] as Record<string, unknown> | null) : null
  const ask = kind ? chainAskIn(body) : null
  if (typeof ask === 'string') return { text: `nothing was changed — ${ask}`, failed: true }
  const project = canvas.project === null ? null : projectById(door.db, canvas.project)
  let asked = args
  if (ask && kind && body && project && !project.missing) {
    const tree = spaceTree(project.path)
    const ids = (value: unknown): string[] | null => (Array.isArray(value) && value.every((one) => typeof one === 'string') ? (value as string[]) : null)
    const moved = kind === 'move' ? ids(body.path) : null
    const parent = kind === 'create' ? (ids(body.parent) ?? []) : (ids(body.parent) ?? moved?.slice(0, -1) ?? [])
    const refused = chainAskRefusal(tree, parent, ask)
    if (refused) return { text: `nothing was changed — ${refused}`, failed: true }
    /* Beside the sibling it comes after, unless the call says where. */
    if (ask.follows !== undefined && body.after === undefined) asked = { ...args, [kind]: { ...body, after: ask.follows } }
  }
  const done = editSpaceAt(canvas, asked, door)
  if (done.failed || !kind || !project) return done
  const unmoved = kind === 'move' && body && Array.isArray(body.path) && body.parent === undefined ? (body.path as string[]) : null
  const path = done.path ?? unmoved
  if (!path) return done
  const placed = await placeInChain(door, project, path, ask, `door:${canvas.id}`)
  return placed ? { ...done, text: `${done.text}\n\n${placed}` } : done
}

/**
 * `edit_space`: one edit of the project's tree of spaces, through the one writer (`editSpaces`), as the
 * person's space picker makes it. A project standing in a space that is removed moves up to what holds it.
 */
function editSpaceAt(canvas: Canvas, args: Record<string, unknown>, door: Door): { text: string; failed: boolean; path?: string[] } {
  const project = canvas.project === null ? null : projectById(door.db, canvas.project)
  if (!project) return { text: `kehikko ${canvas.id} (${canvas.name}) is in no project, so it has no spaces. Pass project (a project’s folder, name or id) to edit the spaces of any project this host knows.\n\n${roster(door.db)}`, failed: true }
  if (project.missing) return { text: missingSaid(project), failed: true }
  /* The root space is the project itself (protocol 2.129.0): it is called Root and has no name to change. */
  const asked = args.rename as { path?: unknown } | undefined
  if (asked && typeof asked === 'object' && Array.isArray(asked.path) && asked.path.length === 0) return { text: ROOT_RENAME_SAYS, failed: true }
  /* An edit of a space's own record, on its own: its sections (protocol 2.158.0) or its summary (2.159.0). */
  const own = ownEditAt(project, args, door)
  if (own) return own
  const before = spaceTree(project.path)
  const read = spaceEditIn(args)
  if (!read) return { text: 'nothing was changed — name exactly one of create: { parent, name, summary, after?, kehikko? }, rename: { path, name }, describe: { path, summary }, move: { path, after?, parent? }, remove: { path, confirm }, addParent / removeParent / rehome: { path, parent }.', failed: true }
  /* Either path of a space listed under several parents names it: its home from here on (#675). */
  const edit = homeEdit(before, read)
  /* The new space's one kehikko, chosen by its creator and checked before anything is made (`newSpaceKehikko.ts`). */
  const plan = 'create' in edit ? planIn(door, project.id, (args.create as Record<string, unknown>).kehikko) : null
  if (plan && !plan.ok) return { text: `nothing was changed — ${plan.why}`, failed: true }
  const section = 'create' in edit ? (args.create as Record<string, unknown>).section : undefined
  /* Every new space says what it provides (protocol 2.159.0), and goes in a section its parent has. */
  const createRefused = 'create' in edit ? (summaryRefusal(edit.create.summary) ?? createSectionRefusal(project.path, edit.create.parent, section)) : null
  if (createRefused) return { text: `nothing was changed — ${createRefused}`, failed: true }
  const done = editSpaces(project.path, edit)
  /* The spaces it changed are told when this conversation says the reorganization is complete, or its turn ends (`reorganize.ts`). */
  if (done.outcome === 'changed') door.reorganizations?.edited(project, organizerOf(door), edit, before)
  if (done.outcome === 'confirm') {
    /* What is filed under it and its sub-spaces, counted per kind (`spaceLifecycle.ts`). */
    const preview = 'remove' in edit ? (door.spacePreview?.(project, edit.remove.path) ?? null) : null
    return { text: preview ? `${deletePreviewSaid(preview)} Ask again with confirm: true to delete it, once the person said so.` : done.why, failed: false }
  }
  if (done.outcome !== 'changed') return { text: done.outcome === 'unchanged' ? `Already so; nothing was changed.${done.why ? ` ${done.why}` : ''}` : `nothing was changed — ${done.why}`, failed: done.outcome !== 'unchanged' }
  const sectionSaid = 'create' in edit && done.path ? placeCreated(project.path, done.path, section) : ''
  const said = done.path ? spaceAt(done.tree, done.path) : null
  /* Before the spaces are said to the pages, so a page that goes into the new space opens its kehikko. */
  const given = plan?.ok && done.path ? giveSpaceKehikko(door.db, project.id, done.path, said?.[said.length - 1]?.name ?? ('create' in edit ? edit.create.name : ''), plan.plan) : null
  if (given?.ok) {
    door.wake(given.canvas.id)
    door.spaceKehikotChanged?.()
  }
  if ('remove' in edit) {
    const now = readSubject(door.db, project.id)
    const here = now ? spaceOfSubject(now) : null
    const gone = edit.remove.path
    if (here && gone.every((id, at) => here.ids[at] === id)) {
      const up = gone.slice(0, -1)
      setSubject(door.db, project.id, up.length ? { space: { ids: up } } : { epic: null })
      keep(door.db, project.id)
    }
  }
  door.epicsChanged(project.id)
  const top = 'create' in edit ? (done.path ?? edit.create.parent)[0] : spaceEditPath(edit)[0]
  if (top) door.epicWritten?.(project.id, top)
  const kehikkoSaid = given ? ` ${given.ok ? given.said : `Its kehikko could not be made (${given.why}); it uses the kehikko of the space above it until the person chooses one.`}` : ''
  const listed = parentsDone(edit, done.tree, done.path)
  if (listed) return { ...(done.path ? { path: [...done.path] } : {}), text: `${listed} The spaces of ${project.name} now:\n${spacesText(done.tree)}`, failed: false }
  return {
    ...(done.path && !('remove' in edit) ? { path: [...done.path] } : {}),
    text: `${'remove' in edit ? `Deleted ${edit.remove.path.join('/')}: it is under Deleted in the space picker, everything filed under it kept, and the person can restore it with one press` : `Done: ${said ? `${spaceSaid(said)} (${done.path!.join('/')})` : done.path?.join('/')}`}.${sectionSaid}${kehikkoSaid} The spaces of ${project.name} now:\n${spacesText(done.tree)}`,
    failed: false,
  }
}

/** `sections` (`editSections.ts`) or `describe` (`describeSpace.ts`) in edit_space: made and told, or null when neither is asked. */
function ownEditAt(project: { id: number; path: string; name: string }, args: Record<string, unknown>, door: Door): { text: string; failed: boolean } | null {
  if (args.sections !== undefined && args.sections !== null) return editSectionsAt(project, args.sections, door)
  if (args.describe !== undefined && args.describe !== null) return describeSpaceAt(project, args, door)
  return null
}

/** The creator's kehikko choice, its `from.project` turned from a folder, name or id into one of this host's projects, and checked. */
function planIn(door: Door, project: number, raw: unknown): { ok: true; plan: KehikkoPlan } | { ok: false; why: string } {
  let asked = raw
  const from = raw && typeof raw === 'object' ? (raw as { from?: unknown }).from : undefined
  if (from && typeof from === 'object' && (from as { project?: unknown }).project !== undefined && (from as { project?: unknown }).project !== null) {
    const found = projectIn(door.db, (from as { project: unknown }).project)
    if (!found.ok) return { ok: false, why: found.why }
    if (found.project.missing) return { ok: false, why: missingSaid(found.project) }
    asked = { ...(raw as object), from: { ...(from as object), project: found.project.id } }
  }
  const choice = kehikkoChoiceIn(asked)
  return choice.ok ? kehikkoPlanOf(door.db, project, choice.choice) : choice
}

/**
 * `create_epic`: the older words for `edit_space` with create: { parent: [], name } — the same edit, through the
 * same writer, told and answered the same way. Only the title and the id are checked here, for their bounds.
 */
function createEpicAt(
  canvas: Canvas,
  args: Record<string, unknown>,
  door: Door,
): { text: string; failed: boolean } {
  const title = textIn(args.title)
  if (title === null || title === undefined) {
    return {
      text: `create_epic needs title: one line of text, at most ${MAX_TEXT} characters, e.g. title: "The page is components".`,
      failed: true,
    }
  }
  const slug = textIn(args.slug)
  if (slug === null) {
    return { text: 'slug, when given, is a string of lowercase letters, digits and dashes.', failed: true }
  }
  return editSpaceAt(canvas, { create: { parent: [], name: title, summary: args.summary, ...(slug ? { id: slug } : {}) } }, door)
}

/**
 * `set_parts`: one edit of an epic's list of parts, in the project this
 * kehikko stands in.
 *
 * The arguments go through the protocol's own schema for `parts.set`, and are
 * then the edit of the tree they name, made by `edit_space` — the one writer,
 * the same telling and the same answer — so a part is a space like any other
 * and removing one marks it deleted. Nothing is picked.
 */
function setPartsAt(
  canvas: Canvas,
  args: Record<string, unknown>,
  door: Door,
): { text: string; failed: boolean } {
  const project = canvas.project === null ? null : projectById(door.db, canvas.project)
  if (!project) {
    return {
      text:
        `kehikko ${canvas.id} (${canvas.name}) is in no project, so there is no space whose sub-spaces could be edited. `
        + `Pass project (a project’s folder, name or id) to act on any project this host knows.\n\n${roster(door.db)}`,
      failed: true,
    }
  }
  if (project.missing) return { text: missingSaid(project), failed: true }
  const here = door.here && door.here.project.id === project.id ? door.here : null
  const unnamed = args.epic === undefined || args.epic === null
  const epic = !unnamed ? args.epic : here ? here.epic : readSubject(door.db, project.id)?.epic
  /* A conversation with no place (one that kept no session) editing "the epic" edits the one on screen, and is told so. */
  const note = unnamed && !here && door.here === null ? UNPLACED_PARTS : ''
  if (typeof epic !== 'string' || !epic) {
    return {
      text: here
        ? 'This conversation belongs to no space, so set_parts needs epic: the id of one of the project’s top-level spaces. edit_space edits a space at any depth by its path.'
        : `${project.name} is in ${readSubject(door.db, project.id)?.scope === 'project' ? 'all spaces, not one' : 'no space'}, so set_parts needs epic: the id of one of its top-level spaces. edit_space edits a space at any depth by its path.`,
      failed: true,
    }
  }
  const given = Object.fromEntries(
    (['add', 'rename', 'move', 'remove'] as const).filter((key) => args[key] !== undefined && args[key] !== null).map((key) => [key, args[key]]),
  )
  const parsed = methodParams['parts.set'].safeParse({ epic, ...given })
  const edit = parsed.success ? editIn(parsed.data) : null
  if (!parsed.success || !edit) {
    const issue = parsed.success ? undefined : parsed.error.issues[0]
    const where = issue?.path.length ? `${issue.path.join('.')}: ` : ''
    return {
      text:
        `nothing was changed — ${where}${issue?.message ?? 'name exactly one of add, rename, move or remove'}. `
        + 'set_parts takes one of add: { name, after? }, rename: { id, name }, move: { id, after? }, remove: { id }.',
      failed: true,
    }
  }

  /* The older words for one edit of the tree (`partsAsSpaces.ts`), made by edit_space: a remove is the same restorable
     mark, asked again with confirm the same way. */
  const confirm = (args.remove as { confirm?: unknown } | undefined)?.confirm === true
  const asked = spaceEditOfParts(spaceTree(project.path), parsed.data.epic, edit, confirm)
  if (!asked.ok) return { text: `nothing was changed — ${asked.why}`, failed: true }
  /* A new sub-space says what it provides, as every new space does (protocol 2.159.0). */
  const summary = (args.add as { summary?: unknown } | undefined)?.summary
  const done = editSpaceAt(canvas, 'create' in asked.edit ? { create: { ...asked.edit.create, summary } } : asked.edit, door)
  return note ? { ...done, text: `${done.text}\n\n${note}` } : done
}

const UNPLACED_PARTS =
  'This conversation is not recorded under any place, so set_parts fell back to the space open on screen — the '
  + 'person’s current view, not a record. If that is not this conversation’s space, name its top-level space as epic in the call.'
