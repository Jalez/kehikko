import { placeSpaceIds } from 'kehikot-module-protocol'
import type { Database } from 'bun:sqlite'
import { INBOX_VIA, type AgentSessionRef, type SessionAt } from 'kehikot-module-protocol'
import { shownPrimary } from '../../src/shared/kehikkoSettings.ts'
import type { Inbox } from '../inbox/inbox.ts'
import type { AgentMessages } from '../messages/agentMessages.ts'
import { HOST_ID } from '../projects/kehikot.ts'
import { routingSettings } from '../projects/kehikkoSettings.ts'
import { listProjects, projectById } from '../projects/projects.ts'
import { spaceStepsOf } from '../projects/spaceSteps.ts'
import { spaceTreeView } from '../projects/spaces.ts'
import { DecisionAnswers, syncDecision, type Decision } from './decisionAnswersStore.ts'
import { DECISIONS_MODULE, decisionItems, PlanDecisions, type DecisionSources } from './planDecisions.ts'

export interface Wiring {
  objectives?: DecisionSources['objectives']
  db: Database
  inbox: Inbox
  trackers: { statesAmong: DecisionSources['refStates'] }
  agentMessages: AgentMessages
  wakes: {
    messagesChanged(project: number): void
    inboxChanged(project: number, rev: number): void
  }
  recipients(project: number): Promise<SessionAt[]>
  agentModulesOn(project: number, key: string): string[]
  answering(module: string): boolean
  notify(project: number, to: AgentSessionRef): void
  origin(module: string): string | undefined
  descriptor(module: string): unknown
}

export function wireDecisions(deps: Wiring) {
  const { db, inbox, trackers, agentMessages, wakes, agentModulesOn, answering } = deps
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
        // kehikot-polling: allow retrying an outstanding answer while the planner or an agent is offline
        if (decisionAnswers.pending(project)) setTimeout(attempt, 60_000).unref()
        else retrying.delete(project)
      }
    }
    queueMicrotask(attempt)
  }
  const decisionSources: DecisionSources = { db, objectives:deps.objectives, tree: spaceTreeView, stepsOf: spaceStepsOf, refStates: (root, refs) => trackers.statesAmong(root, refs) }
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
      return (await deps.recipients(project)).flatMap(({ module, session, place }) => {
        if (!place || !answering(module)) return []
        const key = place.kehikko
        const primary = key && shownPrimary(agentModulesOn(project, key), routingSettings(db, project, key, placeSpaceIds({ ...place, space: place.space ?? undefined }).join('/'), agentModulesOn))
        return [{ module, session, primary: primary === module, space: place.space ? [...place.space] : null }]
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
      if (saved.module === 'kehikko.objectives') return true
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
