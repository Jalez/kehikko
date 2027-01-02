import { activityRowsFor, earlierLines } from '../../inbox/inboxText.ts'
import { readSubject, spaceOfSubject } from '../../projects/canvases.ts'
import { linkWords } from './linkWords.ts'
import { projectById } from '../../projects/projects.ts'
import { placeIds } from '../../messages/doorPlaces.ts'
import { spaceLayoutsText } from '../spaceLayoutsText.ts'
import { canvasText } from '../canvasText.ts'
import { KEHIKKO_PROPERTY } from '../params.ts'
import { kehikkoTool } from '../tool.ts'
import { turnWords } from '../turnWords.ts'

export const readCanvas = kehikkoTool({
  name: 'read_canvas',
  schema: {
    description:
      'What is arranged on a kehikko: which containers are on it, which of them have been picked out as targets, '
      + 'the project folder it is standing in, and the space it is about, with the project’s whole tree of spaces '
      + 'and each space’s path of ids (what set_my_place, jump and edit_space take) — and which registered modules '
      + 'are NOT on it, which is what place_modules can add — and how its modules affect each other (who follows '
      + 'whose passage, who shows whose pages, whose tools an agent session is handed), each connection on or '
      + 'switched off by the person for this kehikko. Only the person switches them. Each container says its scope '
      + '— what its content belongs to: This computer, Project, Space, Sub-space or Kehikko — and whether the '
      + 'person changed it from the module’s default; only the person changes a scope. A kehikko is one person’s '
      + 'workspace. Modules are also grouped by layout for the exact space, with the recorded and visible layouts '
      + 'marked separately. Read it before acting on the selected module.',
    inputSchema: { type: 'object', properties: { ...KEHIKKO_PROPERTY }, required: [] },
  },
  async run({ door, canvas, how, placed }) {
    const seen = await door.seen()
    const at = placed()
    const open = door.which()
    const watched = door.watched?.() ?? (open.ok ? [open.id] : [])
    const text = canvasText({
      db: door.db,
      canvas,
      how,
      seen,
      declared: door.headers ? door.headers.on(canvas.id) : undefined,
      describing: 'all',
      activity: door.inbox && canvas.project !== null ? activityRowsFor(door.inbox, door.db, canvas.project) : undefined,
      earlier: door.inbox && canvas.project !== null ? earlierLines(door.inbox, door.db, canvas.project, 5, Date.now()) : undefined,
      placed: at,
      multipleOpen: watched.length > 1,
      location: door.headers?.location?.(canvas.id),
      address: door.headers?.address?.(canvas.id),
      footed: door.headers?.footers?.(canvas.id),
    })
    /* The space it is about: the conversation's place, else the project's open one. */
    const project = canvas.project === null ? null : projectById(door.db, canvas.project)
    const here = at?.here && at.here.project.id === canvas.project ? at.here : null
    const subject = canvas.project === null ? null : readSubject(door.db, canvas.project)
    const space = here ? (here.space ?? null) : subject ? (spaceOfSubject(subject)?.ids ?? null) : null
    const subjectSpace = subject ? (spaceOfSubject(subject)?.ids ?? []) : []
    const layouts = project && !project.missing
      ? spaceLayoutsText(door, canvas, seen, here ? placeIds(here) : subjectSpace, subjectSpace, here?.canvas?.id, watched)
      : ''
    /* Protocol 2.138.0: whose turn its child spaces are (a step is a child space), at any depth; Root's when it is about the project. */
    const turns = await turnWords(door, project?.path ?? null, space ?? (here?.epic ? [here.epic] : []))
    /* The links of the space it is about (protocol 2.121.0): what it waits for, blocks and shares with. */
    const links = project && !project.missing ? linkWords(project, space) : ''
    return { text: [text, layouts, turns, links].filter(Boolean).join('\n'), failed: false }
  },
})
