import { type AgentMessage, messageReadResult } from 'kehikot-module-protocol'
import type { DoorMessageDeps } from '../../messages/doorMessages.ts'
import type { MessageAsked } from '../../messages/messageRoutes.ts'
import { answerDoorMessage, doorMessageTools } from '../../messages/doorMessages.ts'
import { doorTool } from '../tool.ts'
import { projectArg } from '../where.ts'

/** Use the same read as the protocol formatter. A second read could mark new mail as seen. */
function withQuestionHints(deps: DoorMessageDeps, hints: string[], project?: string): DoorMessageDeps {
  function collect(answer: MessageAsked) {
    if (!answer.ok) return
    const { messages, you } = messageReadResult.parse(answer.data)
    const self = (from: AgentMessage['from']) => from.module === you?.module && from.session === you.session
    const answered = new Set(messages.filter((m) => self(m.from)).map((m) => m.replyTo))
    const pending = messages.filter((m) => m.kind === 'question' && !self(m.from) && !answered.has(m.id))
    const first = pending[0]
    if (!first) return
    const ids = pending.slice(0, 3).map((m) => '#' + m.id).join(', ') + (pending.length > 3 ? ', …' : '')
    const args = { replyTo: first.id, body: 'Your answer', project }
    hints.push(`Questions without your reply in this read (${ids}): send_message(${JSON.stringify(args)}). Use the exact question ID and omit "to" to reply to its sender alone.`)
  }
  return {
    ...deps,
    async serverAnswer(...args) {
      const result = await deps.serverAnswer(...args)
      if (args[1] === 'messages.read') collect(result)
      return result
    },
    outside: {
      ...deps.outside,
      read(...args) {
        const result = deps.outside.read(...args)
        collect(result.asked)
        return result
      },
    },
  }
}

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
      const id = args.replyTo
      if (name === 'send_message' && id !== undefined && (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1)) {
        return { failed: true, text: 'Nothing sent. Use the positive integer from read_messages as replyTo, without the # sign. Omit "to" to reply to the sender alone.' }
      }
      const hints: string[] = []
      const deps = name === 'read_messages' ? withQuestionHints(door.messaging, hints, named.project?.path) : door.messaging
      const answer = await answerDoorMessage(name, args, door.here, deps, door.session ?? null, named.project)
      if (hints.length) answer.text += '\n' + hints.join('\n')
      return named.added ? { ...answer, text: `${named.added} ${answer.text}` } : answer
    },
  }),
)
