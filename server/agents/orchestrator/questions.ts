import { LIMITS, digestName, type DigestFact, type OrchestrationEvent, type SpaceNode } from 'kehikot-module-protocol'

import type { Entry } from '../../../src/shared/inbox.ts'
import { QUESTION_SAYS, questionForOrchestrator, type QuestionWaits } from '../../../src/shared/orchestrator.ts'
import { spacesOfPlace } from '../../../src/shared/spaces.ts'
import type { Project } from '../../projects/projects.ts'
import type { OrchestratorRow, OrchestratorStore } from './store.ts'

/**
 * Questions meant for the person, answered by the project orchestrator (host slice H3, plan §4) — only while the
 * person's "The orchestrator may answer questions meant for me" is on.
 *
 * ## Handed over
 *
 * On each look of the watcher, the project's open Inbox entries that ask the person a question about one of a
 * module's conversations are held up to `questionForOrchestrator`: the conversation's module is asked, just then,
 * what it waits for — an ANSWER or a DECISION is handed over, a PERMISSION never (only the person gives leave for a
 * command or a write), and a module that cannot say hands nothing over. Each question handed over is ONE host message
 * to the bound orchestrator (`QUESTION_SAYS.relay`, the question quoted as text), and a `question-for-person` event,
 * a role fact of the protocol's (`concernsOf`), that wakes it once.
 *
 * ## Answered
 *
 * The orchestrator answers with `send_message` to the asking conversation, `replyTo` the message that brought it —
 * the same door in every agent module, so the same in all five. It goes as the orchestrator's own message: a message
 * from its session is never the person's (`from.person` is only ever the person's own, typed through a page). When
 * such a reply is seen, the entry is marked "Answered by the orchestrator" (`Inbox.answerByOrchestrator`, so it no
 * longer needs the person) and its log keeps the act with no Take back: an answer cannot be taken back. A reply that
 * goes elsewhere, or comes once the person turned the switch off, answers nothing here.
 */

export interface QuestionDeps {
  /** The project's open Inbox entries. */
  entries(project: number): readonly Entry[]
  /** What the conversation's module says it waits for the person for, asked now; null when it says none or cannot be asked. */
  waits(project: Project, module: string, session: string): Promise<QuestionWaits>
  /** Whether a conversation is held with the stopped orchestrator (`Orchestration.withheld`). */
  held(project: number, module: string, session: string): boolean
  /** Messages the orchestrator's session sent replying to this message: who to, the body, and whether it was the person's. */
  replies(project: number, self: { module: string; session: string }, to: number): readonly { id: number; body: string; to: { module: string; session: string } | null; person: boolean }[]
  /** Mark the entry answered by the orchestrator (`Inbox.answerByOrchestrator`); false when it no longer asks that question. */
  answered(project: number, module: string, id: string, entered: number, text: string): boolean
}

/** A question handed to the orchestrator, as it is kept (`orchestrator_events`, kind `question`) until answered or gone. */
interface Handed {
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
  const ids = spacesOfPlace(entry.place)[0]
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
    ? { key: body.key, message: body.message, module: body.module, id: body.id, entered: body.entered, session: body.session, from: typeof body.from === 'string' ? body.from : body.module, where: typeof body.where === 'string' ? body.where : 'the project' }
    : null

export class OrchestratorQuestions {
  constructor(
    private readonly deps: QuestionDeps,
    private readonly store: Pick<OrchestratorStore, 'events' | 'addEvent' | 'dropEvent' | 'log' | 'now'>,
    private readonly say: (project: number, to: { module: string; session: string }, body: string) => { ok: true; id: number } | { ok: false; why: string },
    private readonly nameOf: (module: string) => string,
  ) {}

  /**
   * Hand over what may be (each once), and add an event for every question handed over and not answered yet: the
   * protocol's rule then says whether it wakes the orchestrator. Nothing at all while the switch is off.
   */
  async look(project: Project, bound: OrchestratorRow, tree: readonly SpaceNode[], add: (event: OrchestrationEvent, fact?: Omit<DigestFact, 'kind'>) => void): Promise<number> {
    const self = bound.module && bound.session ? { module: bound.module, session: bound.session } : null
    if (!self || !bound.on || !bound.settings.answersForMe) return 0
    const handed = this.#handed(project.id)
    let more = 0
    for (const entry of this.deps.entries(project.id)) {
      const key = keyOf(entry)
      if (handed.some((one) => one.key === key)) continue
      const session = entry.session?.slice(0, LIMITS.SHOW_ID)
      const first = questionForOrchestrator(entry, { answersForMe: true, self, waits: 'answer', held: session ? this.deps.held(project.id, entry.module, session) : false })
      if (!first.ok || !session) continue
      /* Asked only of what passes everything else: what the conversation waits for, from its own module, now. */
      const waits = await this.deps.waits(project, entry.module, session).catch((): QuestionWaits => null)
      if (!questionForOrchestrator(entry, { answersForMe: true, self, waits, held: false }).ok) continue
      const from = digestName(entry.name || this.nameOf(entry.module), entry.module)
      const where = whereOf(tree, entry)
      const sent = this.say(project.id, self, QUESTION_SAYS.relay({ from, module: entry.module, session, where, text: entry.question!.text }).slice(0, LIMITS.MESSAGE_BODY))
      if (!sent.ok) continue
      const one: Handed = { key, message: sent.id, module: entry.module, id: entry.id, entered: entry.entered, session, from, where }
      this.store.addEvent(project.id, 'question', { ...one })
      handed.push(one)
      more += 1
    }
    for (const one of handed) add({ kind: 'question-for-person', key: one.key, by: 'other' }, { from: one.from, message: one.message })
    return more
  }

  /**
   * What the orchestrator answered: each question handed over that it replied to, as itself, to the asking
   * conversation, while the switch is on. The entry is marked answered by it, the act logged (no Take back), and the
   * question let go. A question not answered within a week is let go too.
   */
  answers(project: Project, bound: OrchestratorRow): number {
    const self = bound.module && bound.session ? { module: bound.module, session: bound.session } : null
    let answered = 0
    for (const event of this.store.events(project.id, 'question')) {
      const one = handedOf(event.body)
      if (!one || this.store.now() - event.at > HANDED_KEEP_MS) {
        this.store.dropEvent(project.id, event.id)
        continue
      }
      if (!self || !bound.on || !bound.settings.answersForMe) continue
      const reply = this.deps.replies(project.id, self, one.message).find((said) => !said.person && said.to?.module === one.module && said.to.session === one.session)
      if (!reply) {
        /* Its module withdrew the question (the person answered it in the conversation, or it moved on): let go. */
        if (!this.deps.entries(project.id).some((entry) => keyOf(entry) === one.key)) this.store.dropEvent(project.id, event.id)
        continue
      }
      const marked = this.deps.answered(project.id, one.module, one.id, one.entered, reply.body)
      this.store.log(project.id, 'answer', QUESTION_SAYS.logged(one.from, one.where, reply.body), null)
      this.store.dropEvent(project.id, event.id)
      if (marked) answered += 1
    }
    return answered
  }

  #handed(project: number): Handed[] {
    return this.store.events(project, 'question').flatMap((event) => {
      const one = handedOf(event.body)
      return one ? [one] : []
    })
  }
}
