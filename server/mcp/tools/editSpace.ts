import { methodParams, spaceAt, spaceSaid } from 'kehikot-module-protocol'

import { editIn } from '../../../src/shared/parts.ts'
import { readSubject, setSubject, spaceOfSubject, type Canvas } from '../../projects/canvases.ts'
import { createEpic, editParts } from '../../projects/holdings.ts'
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
import { missingSaid, quoted, roster, spacesText } from '../words.ts'
import { deletePreviewSaid } from '../../../src/shared/spaceLifecycle.ts'

/** Said in edit_space's description: create a sub-space for substantial work no sub-space fits, and start it there (the protocol's `delegateLine`). */
export const DELEGATE_CREATE =
  'Delegate: when substantial work fits none of your space’s sub-spaces, create one for it here (a short name for what it is for, under your space) and start the work there with start_in_space, rather than doing it yourself.'

export const editSpace = kehikkoTool({
  name: 'edit_space',
  schema: {
    description:
      'Make ONE edit to the tree of spaces of the project a kehikko is standing in: create a space, rename one, '
      + 'move one, or remove one — at any depth. This is the tool for spaces; create_epic and set_parts are older '
      + 'names for the same edits at the top two levels. A space can hold spaces to any depth. One space has one '
      + 'kehikko: create chooses the new space’s with kehikko — { use } one of the project’s kehikot (key, exact name or '
      + 'id), { from: { project?, kehikko }, take?, name? } a new one made from another (as create_kehikko with from), or '
      + '{ name? } a new empty one; left out, a new empty kehikko named as the space. Only the person swaps a space’s '
      + 'kehikko later (offer them a jump instead). A space is named by its path of ids from the top, e.g. ["auth", "login", '
      + '"errors"], which read_canvas prints (epic and part are the older names of a top-level space and its '
      + 'direct sub-spaces, with the same ids). create: { parent: [] for a top-level space or the path of the space to '
      + 'make it in, name, after?, kehikko? }. rename: { path, name }. move: { path, after?, parent? } — after: the id it '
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
      + '.kehikot/host/epics/*.json by hand. '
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
            after: { type: ['string', 'null'] },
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
          required: ['name'],
        },
        rename: { type: 'object', properties: { path: { type: 'array', items: { type: 'string' } }, name: { type: 'string' } }, required: ['path', 'name'] },
        move: {
          type: 'object',
          properties: { path: { type: 'array', items: { type: 'string' } }, after: { type: ['string', 'null'] }, parent: { type: 'array', items: { type: 'string' } } },
          required: ['path'],
        },
        remove: { type: 'object', properties: { path: { type: 'array', items: { type: 'string' } }, confirm: { type: 'boolean' } }, required: ['path'] },
      },
      required: [],
    },
  },
  run: ({ door, canvas }, args) => editSpaceAt(canvas, args, door),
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
    return { text: 'Nothing was held to tell: this conversation is not one Kehikot keeps a session of, so the spaces its edits changed were told at once.', failed: false }
  }
  const { told } = door.reorganizations.complete(project.id, organizer, summary ?? null)
  if (!told.length) return { text: `Done. Nobody was told: no live conversation is in a space your edits in ${project.name} changed (or nothing was held).`, failed: false }
  return { text: `Done. Told ${told.length} conversation${told.length === 1 ? '' : 's'}: ${told.map((one) => `${one.module} ${one.session} (${one.space})`).join('; ')}.`, failed: false }
}

export const createEpicTool = kehikkoTool({
  name: 'create_epic',
  schema: {
    description:
      'Create a top-level space in the project a kehikko is standing in (older name: an epic; edit_space with '
      + 'create: { parent: [], name } is preferred and does the same). One file, .kehikot/host/epics/<id>.json, '
      + 'with the id, the title and today’s date, and nothing else invented — steps and prose come later, through '
      + 'the host. The id is derived from the title (lowercase, dashes) unless you give one as slug. The person '
      + 'sees the space appear in their picker at once. It does NOT open the space on the kehikko: which space '
      + 'somebody is looking at is theirs to change, so if you want them to look at it, say so to them. An id that '
      + 'is already a top-level space here is refused, never overwritten. A project with no .kehikot/host/epics '
      + 'gets the directory made. Pass project to make it in any project this host knows; never write the file by hand.',
    inputSchema: {
      type: 'object',
      properties: {
        ...KEHIKKO_PROPERTY,
        title: {
          type: 'string',
          description: 'What the space is called: one line, at most 200 characters.',
        },
        slug: {
          type: 'string',
          description:
            'The top-level space’s id (older name: its slug), if not the one derived from the title: lowercase letters, digits and '
            + 'dashes, at most 80, starting with a letter or a digit. This is its identity — every module keys '
            + 'its own material by it — and it cannot be changed afterwards, so choose it as a name and not a '
            + 'sentence.',
        },
      },
      required: ['title'],
    },
  },
  run: ({ door, canvas }, args) => createEpicAt(canvas, args, door),
})

export const setParts = kehikkoTool({
  name: 'set_parts',
  schema: {
    description:
      'Make ONE edit to the direct sub-spaces of a top-level space (older name: the parts of an epic) in the '
      + 'project a kehikko is standing in: add one, rename one, move one, or remove one. edit_space is preferred: '
      + 'it does the same at any depth, by path. A sub-space belongs to its space — an id, a name and a place in '
      + 'an order — and every module on the kehikko narrows to the ones a person picks. They are kept in the '
      + 'top-level space’s own file and this is the same writer the person’s picker in the bar uses; they see the '
      + 'change at once. Name exactly one of add, rename, move, remove. The id of a new sub-space is made here '
      + 'from its name and never changes: rename changes the name only, move the order only. remove takes it out '
      + 'of the list and touches nothing else — what modules filed under its id stays theirs. It does not pick or '
      + 'unpick one: what somebody is looking at is theirs. The answer is the whole list as it then stands. '
      + 'read_canvas prints the ids. Pass project to edit any project this host knows; never edit the file by hand.',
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
          properties: { name: { type: 'string' }, after: { type: ['string', 'null'] } },
          required: ['name'],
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
          description: 'Take the sub-space with this id out of the list.',
          properties: { id: { type: 'string' } },
          required: ['id'],
        },
      },
      required: [],
    },
    annotations: {
      title: 'Edit a space’s sub-spaces',
      /* It writes one field of the epic's file. */
      readOnlyHint: false,
      /* One tool, four edits, and a hint cannot vary by argument: `remove`
         takes an entry out and `rename` writes over a name, so the tool as
         a whole is not additive-only and says so. What it cannot do is
         lose anybody's material — a removed part's holdings stay with the
         modules, and adding it again under the same name gives the same id. */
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
 * `edit_space`: one edit of the project's tree of spaces, through the one writer (`editSpaces`), as the
 * person's space picker makes it. A project standing in a space that is removed moves up to what holds it.
 */
function editSpaceAt(canvas: Canvas, args: Record<string, unknown>, door: Door): { text: string; failed: boolean } {
  const project = canvas.project === null ? null : projectById(door.db, canvas.project)
  if (!project) return { text: `kehikko ${canvas.id} (${canvas.name}) is in no project, so it has no spaces. Pass project (a project’s folder, name or id) to edit the spaces of any project this host knows.\n\n${roster(door.db)}`, failed: true }
  if (project.missing) return { text: missingSaid(project), failed: true }
  /* The root space is the project itself (protocol 2.129.0): it is called Root and has no name to change. */
  const asked = args.rename as { path?: unknown } | undefined
  if (asked && typeof asked === 'object' && Array.isArray(asked.path) && asked.path.length === 0) return { text: ROOT_RENAME_SAYS, failed: true }
  const edit = spaceEditIn(args)
  if (!edit) return { text: 'nothing was changed — name exactly one of create: { parent, name, after?, kehikko? }, rename: { path, name }, move: { path, after?, parent? }, remove: { path, confirm }.', failed: true }
  /* The new space's one kehikko, chosen by its creator and checked before anything is made (`newSpaceKehikko.ts`). */
  const plan = 'create' in edit ? planIn(door, project.id, (args.create as Record<string, unknown>).kehikko) : null
  if (plan && !plan.ok) return { text: `nothing was changed — ${plan.why}`, failed: true }
  const before = spaceTree(project.path)
  const done = editSpaces(project.path, edit)
  /* The spaces it changed are told when this conversation says the reorganization is complete, or its turn ends (`reorganize.ts`). */
  if (done.outcome === 'changed') door.reorganizations?.edited(project, organizerOf(door), edit, before)
  if (done.outcome === 'confirm') {
    /* What is filed under it and its sub-spaces, counted per kind (`spaceLifecycle.ts`). */
    const preview = 'remove' in edit ? (door.spacePreview?.(project, edit.remove.path) ?? null) : null
    return { text: preview ? `${deletePreviewSaid(preview)} Ask again with confirm: true to delete it, once the person said so.` : done.why, failed: false }
  }
  if (done.outcome !== 'changed') return { text: done.outcome === 'unchanged' ? 'Already so; nothing was changed.' : `nothing was changed — ${done.why}`, failed: done.outcome !== 'unchanged' }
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
  const top = 'create' in edit ? (done.path ?? edit.create.parent)[0] : ('rename' in edit ? edit.rename.path : 'move' in edit ? edit.move.path : edit.remove.path)[0]
  if (top) door.epicWritten?.(project.id, top)
  const kehikkoSaid = given ? ` ${given.ok ? given.said : `Its kehikko could not be made (${given.why}); it uses the kehikko of the space above it until the person chooses one.`}` : ''
  return {
    text: `${'remove' in edit ? `Deleted ${edit.remove.path.join('/')}: it is under Deleted in the space picker, everything filed under it kept, and the person can restore it with one press` : `Done: ${said ? `${spaceSaid(said)} (${done.path!.join('/')})` : done.path?.join('/')}`}.${kehikkoSaid} The spaces of ${project.name} now:\n${spacesText(done.tree)}`,
    failed: false,
  }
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
 * `create_epic`: a file in the project this kehikko stands in, and nothing on
 * the canvas changed.
 *
 * All of the checking is `createEpic`'s in `holdings.ts` — the same function
 * the page's `+` reaches through `POST /host/epics` — and this end only turns
 * a kehikko into a folder and bounds what it hands over.
 */
function createEpicAt(
  canvas: Canvas,
  args: Record<string, unknown>,
  door: Door,
): { text: string; failed: boolean } {
  const project = canvas.project === null ? null : projectById(door.db, canvas.project)
  if (!project) {
    return {
      text:
        `kehikko ${canvas.id} (${canvas.name}) is in no project, so there is no folder to make a space in. `
        + `Pass project (a project’s folder, name or id) to act on any project this host knows.\n\n${roster(door.db)}`,
      failed: true,
    }
  }
  if (project.missing) return { text: missingSaid(project), failed: true }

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

  const made = createEpic(project.path, { title, slug })
  if (!made.ok) return { text: made.why, failed: true }

  /* The page re-reads its dropdown. NOT `door.wake(canvas.id)`: the kehikko has
     not changed, and a wake that said it had would have the page re-read an
     arrangement that is exactly what it already shows. */
  door.epicsChanged(project.id)
  door.epicWritten?.(project.id, made.epic.slug)

  return {
    text:
      `Created the top-level space ${made.epic.slug} ("${made.epic.title}") in ${project.name} — ${made.file}`
      + (made.madeDirectory ? ', and made .kehikot/host/epics there, which did not exist' : '')
      + `. It is in the picker now. ${project.name} is still in ${
        readSubject(door.db, project.id)?.epic ? `the space ${readSubject(door.db, project.id)?.epic}` : 'no space'
      }: this tool does not switch what somebody is looking at. If they should open it, ask them.`,
    failed: false,
  }
}

/**
 * `set_parts`: one edit of an epic's list of parts, in the project this
 * kehikko stands in.
 *
 * The arguments go through the protocol's own schema for `parts.set`, and the
 * write is `editParts` in `holdings.ts` — the function the picker in the bar
 * and a module's `parts.set` reach — so an agent, a module and a person are
 * refused for the same things and a new part gets the same id whoever asked.
 * Nothing on the canvas changes and nothing is picked.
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

  const done = editParts(project.path, parsed.data.epic, edit)
  if (done.written) door.epicWritten?.(project.id, parsed.data.epic)

  const { outcome, parts, id, why } = done.result
  const list = parts.length ? parts.map((part) => `${part.id} — ${quoted(part.name)}`).join('; ') : 'none'
  const now = `The direct sub-spaces of ${parsed.data.epic} (id — name), in order: ${list}.`
  if (outcome === 'declined') return { text: `nothing was changed — ${why}`, failed: true }
  if (outcome === 'no-such-part') {
    return { text: `nothing was changed — an id or an after names no sub-space of ${parsed.data.epic}. ${now}`, failed: true }
  }
  const did =
    outcome === 'unchanged'
      ? 'It already was as asked, so nothing was written.'
      : 'add' in edit
        ? `Added ${id}.`
        : 'rename' in edit
          ? `Renamed ${id}; its id did not change.`
          : 'move' in edit
            ? `Moved ${id}.`
            : `Removed ${id} from the list; what modules hold under that id was not touched.`
  return { text: `${did} ${now}${note ? `\n\n${note}` : ''}`, failed: false }
}

const UNPLACED_PARTS =
  'This conversation is not recorded under any place, so set_parts fell back to the space open on screen — the '
  + 'person’s current view, not a record. If that is not this conversation’s space, name its top-level space as epic in the call.'
