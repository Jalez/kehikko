import type { Database } from 'bun:sqlite'
import { INBOX_VIA, type AgentSessionRef } from 'kehikot-module-protocol'
import { shownPrimary } from '../src/shared/kehikkoSettings.ts'
import type { Inbox } from './inbox/inbox.ts'
import type { AgentMessages } from './messages/agentMessages.ts'
import type { Working } from './notices/workFacts.ts'
import type { Wakes } from './page/wake.ts'
import { HOST_ID } from './projects/kehikot.ts'
import { readKehikkoSettings } from './projects/kehikkoSettings.ts'
import { listProjects, projectById } from './projects/projects.ts'
import { spaceStepsOf } from './projects/spaceSteps.ts'
import { spaceTreeView } from './projects/spaces.ts'
import type { Trackers } from './trackers/reading.ts'
import { DecisionAnswers, syncDecision, type Decision } from './agents/decisionAnswersStore.ts'
import { DECISIONS_MODULE, decisionItems, PlanDecisions, type DecisionSources } from './agents/planDecisions.ts'

interface Wiring {
  db: Database
  inbox: Inbox
  trackers: Trackers
  agentMessages: AgentMessages
  wakes: Wakes
  workingIn(project: number): Promise<Working[]>
  agentModulesOn(project: number, key: string): string[]
  answering(module: string): boolean
  notify(project: number, to: AgentSessionRef): void
  origin(module: string): string | undefined
  descriptor(module: string): unknown
}

export function wireDecisions(deps: Wiring) {
  const { db, inbox, trackers, agentMessages, wakes, workingIn, agentModulesOn, answering } = deps
  const retrying = new Set<number>()
  // Retry only projects with outstanding work. A restart picks these up from the same ledger.
  function retry(project: number) {
    if (retrying.has(project)) return
    retrying.add(project)
    const attempt = async () => {
      const at = projectById(db, project)
      if (!at || at.missing || !decisionAnswers.pending(project)) {
        retrying.delete(project)
        return
      }
      try {
        await decisionAnswers.flush(project)
      } catch (error) {
        console.warn('Could not deliver a saved step answer', error)
      } finally {
        if (decisionAnswers.pending(project)) setTimeout(attempt, 60_000).unref()
        else retrying.delete(project)
      }
    }
    queueMicrotask(attempt)
  }
  const decisionSources: DecisionSources = { db, tree: spaceTreeView, stepsOf: spaceStepsOf, refStates: (root, refs) => trackers.statesAmong(root, refs) }
  const decisionAnswers = new DecisionAnswers(db, {
    inbox,
    current(project) {
      const targets = new Map<string, Decision>()
      const at = projectById(db, project)
      const root = at && !at.missing ? at.path : null
      if (root) decisionItems(decisionSources, project, root, targets)
      return targets
    },
    changed(project) {
      const root = projectById(db, project)?.path
      if (root) planDecisions.look(root)
      wakes.inboxChanged(project, inbox.rev(project))
      retry(project)
    },
    async recipients(project) {
      return (await workingIn(project)).flatMap(one => {
        const [module, session] = one.key.split('\n')
        if (!module || !session || !answering(module)) return []
        const primary = one.kehikko && shownPrimary(agentModulesOn(project, one.kehikko), readKehikkoSettings(db, project, one.kehikko))
        return [{ module, session, primary: primary === module, space: one.space }]
      })
    },
    send(project, { space, question, answer }, to) {
      return agentMessages.send(project, { module: HOST_ID, name: INBOX_VIA, person: true, session: '', epic: space[0] ?? null,
        parts: space.slice(1, 2), space, kehikko: null }, answer, { session: to }, null, { answers: question }).ok
    },
    notify(project, to) {
      wakes.messagesChanged(project)
      deps.notify(project, to)
    },
    async sync(project, saved) {
      const root = projectById(db, project)?.path
      const origin = deps.origin(saved.module)
      const descriptor = deps.descriptor(saved.module)
      return !!root && !!origin && answering(saved.module) && syncDecision(origin, descriptor, root, saved)
    },
  })
  decisionSources.answers = decisionAnswers
  const planDecisions = new PlanDecisions(
    decisionSources,
    (root) => listProjects(db).find((one) => one.path === root)?.id ?? null,
    (project, items) => wakes.inboxChanged(project, inbox.report(project, DECISIONS_MODULE, 'Kehikot', items, { origin: 'host' }).rev),
  )
  return { decisionAnswers, planDecisions, retry }
}
