import { answerDoorMessage, doorMessageTools } from '../../messages/doorMessages.ts'
import { doorTool } from '../tool.ts'
import { projectArg } from '../where.ts'

/**
 * Messages between agent sessions (protocol 2.95.0): `send_message` and `read_messages`, here, for
 * every conversation, as the protocol words them (`doorMessages.ts`). The conversation is its
 * token's, however it started; with none, its connection's once it named its place (`set_my_place`), and
 * else the answer says why and what to do. `project` is read as every tool of the door reads it
 * (`projectArg`, #556): absent is the conversation's own project.
 */
export const messageTools = doorMessageTools().map(({ name, ...schema }) =>
  doorTool({
    name,
    schema,
    async run({ door }, args) {
      if (!door.messaging) return { text: 'Messages are not kept by this host just now. Nothing was sent or read.', failed: true }
      const named = projectArg(door, args)
      if (!named.ok) return { text: named.why, failed: true }
      const answer = await answerDoorMessage(name, args, door.here, door.messaging, door.session ?? null, named.project)
      return named.added ? { ...answer, text: `${named.added} ${answer.text}` } : answer
    },
  }),
)
