import { LIMITS, digestName, type DigestFact, type OrchestrationEvent, type SpaceNode } from 'kehikot-module-protocol'

import { isPermissionPrompt } from '../../../src/shared/conversationPrompt.ts'
import { needsPerson, type Entry } from '../../../src/shared/inbox.ts'
import { QUESTION_SAYS, questionForParent, type QuestionWaits } from '../../../src/shared/orchestrator.ts'
import { spaceOfPlace } from '../../../src/shared/spaces.ts'
import type { Project } from '../../projects/projects.ts'
import type { ParentRow, ParentStore } from './store.ts'

/**
 * Questions a parent's direct sub-spaces meant for the person, answered by the parent's conversation (protocol
 * 2.128.0) — only while the person's "A space's conversation may answer questions its sub-spaces meant for me" is on.
 * Off, the person answers in the Inbox as ever, and the parent is told only that its sub-space waits (`child-waits`).
 *
 * ## Handed over
 *
 * On each look of the watcher, the open Inbox entries of conversations placed in ONE of the parent's direct sub-spaces
 * (for the root, a top-level space) that ask the person a question are held up to `questionForParent`: the
 * conversation's module is asked, just then, what it waits for — an ANSWER or a DECISION is handed over, a PERMISSION
 * never, and a module that cannot say hands nothing over. Each question handed over is ONE host message to the
 * parent's conversation (`QUESTION_SAYS.relay`, the question quoted as text), and a `question-for-person` event that
 * wakes it once. A grandchild's question goes to its own parent, never past it.
 *
 * ## Answered
 *
 * The parent answers with `send_message` to the asking conversation, `replyTo` the message that brought it — the same
 * door in every agent module. It goes as its own message, never the person's. When such a reply is seen, the entry is
 * marked answered by that space (`Inbox.answerBySpace`, so it no longer needs the person) and the act is kept as its item in the Inbox
 * with no Take back: an answer cannot be taken back.
 */

export interface QuestionDeps {
  current?(row: ParentRow, self: { module: string; session: string }): boolean
  /** The project's open Inbox entries. */
  entries(project: number): readonly Entry[]
  /** What the conversation's module says it waits for the person for, asked now; null when it says none or cannot be asked. */
  waits(project: Project, module: string, session: string): Promise<QuestionWaits>
  /** Whether a conversation is held with a stopped parent (`Orchestration.withheld`). */
  held(project: number, module: string, session: string): boolean
  /** Messages the parent's session sent replying to this message: who to, the body, and whether it was the person's. */
  replies(project: number, self: { module: string; session: string }, to: number): readonly { id: number; body: string; to: { module: string; session: string } | null; person: boolean }[]
  /** Mark the entry answered by the parent space named (`Inbox.answerBySpace`); false when it no longer asks that question. */
  answered(project: number, module: string, id: string, entered: number, text: string, space: string): boolean
}

/** A question handed to a parent, as it is kept (`parent_events`, kind `question`) until answered or gone. */
interface Handed {
  recipient: string | null
  key: string
  message: number
  module: string
  id: string
  entered: number
  session: string
  from: string
  where: string
}

/** How long a question handed over is looked for an answer to. */
const HANDED_KEEP_MS = 7 * 24 * 3_600_000

const keyOf = (entry: Pick<Entry, 'module' | 'id' | 'entered'>): string => `question:${entry.module}:${entry.id}:${entry.entered}`

function whereOf(tree: readonly SpaceNode[], entry: Pick<Entry, 'place'>): string {
  const ids = spaceOfPlace(entry.place)
  if (!ids) return 'the project'
  const names: string[] = []
  let level: readonly SpaceNode[] = tree
  for (const id of ids) {
    const node = level.find((one) => one.id === id)
    names.push(digestName(node?.name ?? id, id))
    level = node?.children ?? []
  }
  return names.slice(-2).join(' › ')
}

const handedOf = (body: Record<string, unknown>): Handed | null =>
  typeof body.key === 'string' && typeof body.message === 'number' && typeof body.module === 'string' && typeof body.id === 'string' && typeof body.entered === 'number' && typeof body.session === 'string'
    ? { recipient: typeof body.recipient === 'string' ? body.recipient : null, key: body.key, message: body.message, module: body.module, id: body.id, entered: body.entered, session: body.session, from: typeof body.from === 'string' ? body.from : body.module, where: typeof body.where === 'string' ? body.where : 'the project' }
    : null

/** Whether an entry's conversation is placed in a direct sub-space of `space` (`[]`, the root: a top-level space); one that only picked it is not (#672). */
export function inChildOf(entry: Pick<Entry, 'place'>, space: readonly string[]): boolean {
  const ids = spaceOfPlace(entry.place)
  return !!ids && ids.length === space.length + 1 && space.every((id, at) => ids[at] === id)
}

export class OrchestratorQuestions {
  constructor(
    private readonly deps: QuestionDeps,
    private readonly store: Pick<ParentStore, 'events' | 'addEvent' | 'dropEvent' | 'log' | 'now' | 'settings'>,
    private readonly say: (project: number, to: { module: string; session: string }, body: string) => { ok: true; id: number } | { ok: false; why: string },
    private readonly nameOf: (module: string) => string,
  ) {}

  /**
   * Hand over what may be (each once), and add an event for every question handed over and not answered yet: the
   * protocol's rule then says whether it wakes the parent. Nothing at all while the switch is off. The keys handed over.
   */
  async look(project: Project, row: ParentRow, self: { module: string; session: string } | null, tree: readonly SpaceNode[], add: (event: OrchestrationEvent, fact?: Omit<DigestFact, 'kind'>) => void): Promise<string[]> {
    if (!self || row.off || row.stoppedAt !== null || !this.store.settings(project.id).answersForMe) return []
    const recipient = JSON.stringify([project.id, self.module, self.session])
    const handed = this.#handed(row.id)
    for (const entry of this.deps.entries(project.id)) {
      if (!inChildOf(entry, row.space)) continue
      const key = keyOf(entry)
      if (handed.some((one) => one.key === key)) continue
      const session = entry.session?.slice(0, LIMITS.SHOW_ID)
      const first = questionForParent(entry, { answersForMe: true, self, waits: 'answer', held: session ? this.deps.held(project.id, entry.module, session) : false })
      if (!first.ok || !session) continue
      /* Asked only of what passes everything else: what the conversation waits for, from its own module, now. */
      const waits = await this.deps.waits(project, entry.module, session).catch((): QuestionWaits => null)
      // The Inbox and the chosen parent may both have changed during the provider call.
      const current = this.deps.entries(project.id).find(one => keyOf(one) === key)
      if (!current || current.session !== entry.session || !inChildOf(current, row.space) ||
          current.question?.text !== entry.question?.text || !this.store.settings(project.id).answersForMe ||
          !questionForParent(current, { answersForMe: true, self, waits, held: this.deps.held(project.id, entry.module, session) }).ok) continue
      if (this.#handed(row.id).some(one => one.key === key)) continue
      if (this.deps.current && !this.deps.current(row, self)) break
      const from = digestName(entry.name || this.nameOf(entry.module), entry.module)
      const where = whereOf(tree, entry)
      const sent = this.say(project.id, self, QUESTION_SAYS.relay({ from, module: entry.module, session, where, text: entry.question!.text }).slice(0, LIMITS.MESSAGE_BODY))
      if (!sent.ok) continue
      const one: Handed = { recipient, key, message: sent.id, module: entry.module, id: entry.id, entered: entry.entered, session, from, where }
      this.store.addEvent(row.id, 'question', { ...one })
      handed.push(one)
    }
    const own = handed.filter(one => one.recipient === recipient)
    for (const one of own) add({ kind: 'question-for-person', key: one.key, by: 'other' }, { from: one.from, message: one.message })
    return own.map((one) => one.key)
  }

  /**
   * What the parent answered: each question handed over that it replied to, as itself, to the asking conversation,
   * while the switch is on. The entry is marked answered by its space (named `spaceName`), the act logged (no Take
   * back), and the question let go. After a week stop asking, retaining the recipient fence while the same question remains open.
   */
  answers(project: Project, row: ParentRow, self: { module: string; session: string } | null, spaceName: string): number {
    let answered = 0
    for (const event of this.store.events(row.id, 'question')) {
      const one = handedOf(event.body)
      const current = one && this.deps.entries(project.id).find(entry => keyOf(entry) === one.key)
      if (!one || !current) {
        this.store.dropEvent(row.id, event.id)
        continue
      }
      if (this.store.now() - event.at > HANDED_KEEP_MS) continue
      if (!self || row.off || row.stoppedAt !== null || !this.store.settings(project.id).answersForMe) continue
      if (one.recipient !== JSON.stringify([project.id, self.module, self.session])) continue
      if (this.deps.current && !this.deps.current(row, self)) continue
      // The module may reuse a question's line for a program prompt while a reply is in flight.
      if (this.deps.held(project.id, one.module, one.session)) continue
      if (!inChildOf(current, row.space) || !needsPerson(current) || isPermissionPrompt(current) || current.session?.slice(0, LIMITS.SHOW_ID) !== one.session) {
        this.store.dropEvent(row.id, event.id)
        continue
      }
      const reply = this.deps.replies(project.id, self, one.message).find((said) => !said.person && said.to?.module === one.module && said.to.session === one.session)
      if (!reply) continue
      const marked = this.deps.answered(project.id, one.module, one.id, one.entered, reply.body, spaceName)
      this.store.log(row.id, 'answer', QUESTION_SAYS.logged(one.from, one.where, reply.body), null)
      this.store.dropEvent(row.id, event.id)
      if (marked) answered += 1
    }
    return answered
  }

  #handed(parent: number): Handed[] {
    return this.store.events(parent, 'question').flatMap((event) => {
      const one = handedOf(event.body)
      if (!one) return []
      // Never hand the same private question to a successor after the answer window expires.
      return this.store.now() - event.at > HANDED_KEEP_MS ? [{ ...one, recipient: null }] : [one]
    })
  }
}
