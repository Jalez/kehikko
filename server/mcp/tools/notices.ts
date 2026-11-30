import { answerDoorNotice, doorNoticeTools } from '../../notices/doorNotices.ts'
import { doorTool } from '../tool.ts'

/**
 * The project's notice board (protocol 2.114.0): `post_notice`, `end_notice` and `read_notices`, here, for
 * every conversation, as the protocol words them (`doorNotices.ts`). A notice warns and blocks nothing;
 * no tool here keeps one, writes as the person, or ends another's.
 */
export const noticeBoardTools = doorNoticeTools().map(({ name, ...schema }) =>
  doorTool({
    name,
    schema,
    run({ door }, args) {
      if (!door.notices) return { text: 'This host keeps no notice board just now. Nothing was posted, ended or read.', failed: true }
      return answerDoorNotice(name, args, door.here, door.notices, door.session ?? null)
    },
  }),
)
