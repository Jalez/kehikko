import type { AgentMessages } from './agentMessages.ts'

/* The watch reads a project's messages for every parent of every look, each read parsing every row (#625): kept while
   no message is newer and none was cleared. What it reads of one (its kind, who sent it, from where, when, its thread)
   does not change after it is sent. Shared: never change what this returns. */
export function messagesForWatch(agentMessages: AgentMessages) {
  const watchMessages = new Map<number, { said: string; all: ReturnType<AgentMessages['all']> }>()
  return function watchedMessages(project: number): ReturnType<AgentMessages['all']> {
    const said = `${agentMessages.newestId(project)}:${agentMessages.count(project)}`
    const had = watchMessages.get(project)
    if (had && had.said === said) return had.all
    const all = agentMessages.all(project)
    watchMessages.set(project, { said, all })
    return all
  }
}
