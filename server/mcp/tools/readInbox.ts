import { LIMITS } from 'kehikot-module-protocol'

import { readInboxText } from '../../inbox/inboxText.ts'
import { KEHIKKO_PROPERTY } from '../params.ts'
import { kehikkoTool } from '../tool.ts'

export const readInbox = kehikkoTool({
  name: 'read_inbox',
  schema: {
    description:
      'The host’s one inbox for a kehikko’s project: what the modules say needs the person (most pressing '
      + 'first: urgent, then the longest waiting), what is working, what has finished and not been seen, and '
      + 'what happened earlier. Each line says who said it before it says what — the name is the host’s, the '
      + 'words in quotes are the module’s. scope "here" (the default) is this conversation’s space (else the one the '
      + 'person stands in) and every space under it, at any depth, plus whatever names no space; "everywhere" is the '
      + 'whole project, which is how to see what is going on in other spaces. earlier is how many earlier lines to list (0 to 100, default 10). '
      + 'A line whose module named the case says "(event <id>: \"<what the module calls it>\")", e.g. a finished '
      + 'session that was research. A line whose module the person turned "Use inbox" off for says "(muted by the '
      + 'person)": it is kept, and the person is not shown it, sounded or counted for it. "its module is not running" '
      + 'says the line may be out of date: its work may go on or have ended, and nothing has said which. Each open line ends with '
      + 'its key ("<module>/<item id>"); a line this conversation raised says "raised by this conversation". Read-only: '
      + 'an agent marks nothing seen and mutes nothing. It may close only the items its own conversation raised '
      + '(close_my_items), and only propose clearing anything else to the person (propose_clearing).',
    annotations: { title: 'Read the inbox', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        ...KEHIKKO_PROPERTY,
        scope: {
          type: 'string',
          enum: ['here', 'everywhere'],
          description: '"here" is this space and every space under it (and what names no space); "everywhere" is the whole project.',
        },
        earlier: {
          type: 'number',
          description: 'How many lines of what happened earlier to list, 0 to 100. Default 10.',
        },
      },
      required: [],
    },
  },
  run({ door, canvas, how }, args) {
    if (!door.inbox) return { text: 'This host does not hold an inbox.', failed: true }
    const scope = args.scope === undefined ? 'here' : args.scope
    if (scope !== 'here' && scope !== 'everywhere') {
      return { text: 'read_inbox takes scope: "here" (this space and below) or "everywhere" (the whole project).', failed: true }
    }
    const asked = args.earlier === undefined ? 10 : args.earlier
    if (typeof asked !== 'number' || !Number.isInteger(asked) || asked < 0 || asked > 100) {
      return { text: 'read_inbox takes earlier: a whole number from 0 to 100 — how many earlier lines to list.', failed: true }
    }
    /* Whose items are this conversation's own: only as its place token resolves, and only in its own project. */
    const here = door.here
    const reader =
      here && here.via === 'token' && here.module && here.conversation && here.project.id === canvas.project
        ? { module: here.module, session: here.conversation.slice(0, LIMITS.SHOW_ID) }
        : null
    /* A conversation's "here" is its own space and below; Root when its place names none; the person's otherwise. */
    const space = here && here.project.id === canvas.project ? (here.space ?? []) : undefined
    return { text: readInboxText(door.inbox, door.db, canvas, how, { scope, earlier: asked, reader, ...(space !== undefined ? { space } : {}) }), failed: false }
  },
})
