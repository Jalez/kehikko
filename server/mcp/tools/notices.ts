import { answerDoorNotice, doorNoticeTools } from '../../notices/doorNotices.ts'
import { doorTool } from '../tool.ts'
import { projectArg } from '../where.ts'

/**
 * The project's notice board (protocol 2.114.0): `post_notice`, `end_notice` and `read_notices`, here, for
 * every conversation, as the protocol words them (`doorNotices.ts`). A notice warns and blocks nothing;
 * no tool here keeps one, writes as the person, or ends another's. `project` is read as every tool of the
 * door reads it (`projectArg`, #556): absent is the conversation's own project, and every answer names the board.
 */
export const noticeBoardTools = doorNoticeTools().map(({ name, ...schema }) =>
  doorTool({
    name,
    schema,
    run({ door }, args) {
      if (!door.notices) return { text: 'This host keeps no notice board just now. Nothing was posted, ended or read.', failed: true }
      const named = projectArg(door, args)
      if (!named.ok) return { text: named.why, failed: true }
      const answer = answerDoorNotice(name, args, door.here, door.notices, door.session ?? null, named.project)
      return named.added ? { ...answer, text: `${named.added} ${answer.text}` } : answer
    },
  }),
)
