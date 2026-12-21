import type { Database } from 'bun:sqlite'
import { decisionAgent, gateOpen, refSettled, LIMITS, stepIsDone, type ActivityItem, type SpaceNode, type StatusStep, type StepRefState } from 'kehikot-module-protocol'

import { promptWords } from '../../src/shared/conversationPrompt.ts'
import type { HostFields } from '../../src/shared/inbox.ts'
import type { DecisionAnswers, Decision } from './decisionAnswersStore.ts'
import { stepStartsOf } from './stepStatus.ts'

/** The host's own Inbox list of a project's open decisions (`HOST_LISTS`). */
export const DECISIONS_MODULE = 'kehikko.decisions'

/**
 * A plan's open decisions, as items of the one record of the Inbox: a `decision` gate that is the person's to make.
 *
 * They used to be drawn by the Inbox's page from its own reading of whose turn each step is, so a person saw "A
 * decision waits for you" with nothing behind it: no Dismiss, no Go to it, and not in `read_inbox`. The record holds
 * them now like everything else that needs the person: seen, dismissed and forgotten the same way, from any project,
 * with Go to it opening the space whose plan holds the gate. Marking the gate done there, or finishing or setting
 * aside every step it holds, leaves it off the next list, which closes the item.
 *
 * Said as one host list per project, whole, when whose turn a step is may have moved (`StepNews`, at most once a
 * second) and once on start. A decision whose owner names an agent is that agent's and is not here. A list that says
 * what the last one said is not written again. Every read is of what the space store already holds.
 */

export interface DecisionSources {
  db: Database
  answers?: DecisionAnswers
  objectives?(project:number,targets:Map<string,Decision>):void
  tree(root: string): readonly SpaceNode[]
  stepsOf(root: string, space: readonly string[]): readonly StatusStep[] | null
  refStates(root: string, refs: readonly string[]): ReadonlyMap<string, 'open' | 'merged' | 'closed'>
}

const clip = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most - 1)}…` : text)

/** Every space of a tree once, with its path of ids and of names; Root first. */
function spacesOf(tree: readonly SpaceNode[]): { ids: string[]; names: string[] }[] {
  const out: { ids: string[]; names: string[] }[] = [{ ids: [], names: [] }]
  const walk = (nodes: readonly SpaceNode[], ids: readonly string[], names: readonly string[]): void => {
    for (const node of nodes) {
      const at = { ids: [...ids, node.id], names: [...names, node.name || node.id] }
      out.push(at)
      walk(node.children, at.ids, at.names)
    }
  }
  walk(tree, [], [])
  return out
}

/** One decision's id: its planner, its space and its gate, so one gate on many steps is one item. */
function idOf(module: string, space: readonly string[], gate: string): string {
  const id = `decision:${module}:${space.join('/')}:${gate}`
  return id.length <= LIMITS.ACTIVITY_ID ? id : `decision:${Bun.hash(id).toString(36)}::${gate}`.slice(0, LIMITS.ACTIVITY_ID)
}

/** The open decisions of a project's plans that are the person's, as the host's list says them. */
export function decisionItems(sources: DecisionSources, project: number, root: string, targets = new Map<string, Decision>()): ActivityItem[] {
  const out = new Map<string, ActivityItem & HostFields>()
  for (const { ids, names } of spacesOf(sources.tree(root))) {
    const steps = (sources.stepsOf(root, ids) ?? []).filter((step) => step.gates.some((gate) => gate.kind === 'decision' && !gate.done))
    if (!steps.length) continue
    const refs = [...new Set(steps.flatMap((step) => [...step.refs, ...step.gates.flatMap(g => g.ref ? [g.ref] : [])]))]
    const states = refs.length ? sources.refStates(root, refs) : new Map<string, StepRefState>()
    const refState = (ref: string): StepRefState => states.get(ref) ?? 'unknown'
    const starts = ids.length === 1 ? stepStartsOf(sources.db, project, ids[0]!) : []
    for (const step of steps) {
      if (step.aside || stepIsDone(step, refState)) continue
      const runs = starts.filter((one) => one.step.module === step.module && one.step.id === step.id).map((one) => ({ agent: one.agent, session: one.conversation, state: 'unknown' as const, at: new Date(one.at).toISOString() }))
      for (const gate of step.gates) {
        const id = idOf(step.module, ids, gate.id)
        if (gate.kind !== 'decision' || !gateOpen(gate, refState) || out.has(id) || decisionAgent(gate.owner, runs)) continue
        if (gate.ref && refSettled(refState(gate.ref))) continue
        const inline = !gate.ref && !promptWords(gate.title)
        const context = [step.title, ...names].join(' · ')
        const item: ActivityItem & HostFields = {
          ...(gate.ref ? { action: 'external' as const, refs: [gate.ref] } :
            inline ? { question: { text: gate.title, to: { module: DECISIONS_MODULE, session: step.id } } } : {}),
          id,
          state: 'attention',
          label: clip(gate.title, LIMITS.ACTIVITY_LABEL),
          detail: clip([context, gate.note, gate.ref].filter(Boolean).join(' — '), LIMITS.ACTIVITY_DETAIL),
          priority: 'low',
          ...(ids.length ? { place: { epic: ids[0]!, ...(ids.length > 1 ? { parts: [ids[1]!] } : {}), space: [...ids] } } : {}),
        }
        out.set(id, item)
        if (inline) targets.set(id, { item, module: step.module, space: ids, step: step.id, gate: gate.id, question: gate.title })
      }
    }
  }
  const extra = new Map<string,Decision>()
  sources.objectives?.(project,extra)
  for (const [id,d] of extra) { targets.set(id,d); out.set(id,d.item) }
  sources.answers?.overlay(project, out)
  return [...out.values()].slice(0, LIMITS.ACTIVITY_ITEMS)
}

/** Says each project's open decisions to the record, when they changed. */
export class PlanDecisions {
  readonly #said = new Map<number, string>()

  constructor(
    private readonly sources: DecisionSources,
    private readonly projectOf: (root: string) => number | null,
    private readonly report: (project: number, items: ActivityItem[]) => void,
  ) {}

  look(root: string): void {
    const project = this.projectOf(root)
    if (project === null) return
    const items = decisionItems(this.sources, project, root)
    const said = JSON.stringify(items)
    if (this.#said.get(project) === said) return
    this.report(project, items)
    this.#said.set(project, said)
  }
}
