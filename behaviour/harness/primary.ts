/** The world of `@world:primary` (`features/primary.feature`): one project with two kehikot, wired as the host wires them. */
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_TASKS, type ServiceProvider } from 'kehikot-module-protocol'

import { agentsOnIn, kehikkoAtIn } from '../../server/agents/kehikkoAgents.ts'
import { taskAgentOn, type TaskAgentDeps } from '../../server/agents/taskAgent.ts'
import { AgentMessages, type Reader } from '../../server/messages/agentMessages.ts'
import { createCanvas, editCanvas, listCanvases, open, type Canvas, type PlacementInput } from '../../server/projects/canvases.ts'
import { editKehikkoSettings, takesNewsAt } from '../../server/projects/kehikkoSettings.ts'
import { addProject } from '../../server/projects/projects.ts'
import { SpaceKehikot } from '../../server/projects/spaceKehikot.ts'
import type { GherkinWorld as World } from 'kehikot-module-protocol/testing/gherkin'

export const ALPHA = 'kehikot.alpha'
export const BETA = 'kehikot.beta'
const NAMES: Record<string, string> = { [ALPHA]: 'Alpha', [BETA]: 'Beta' }

/**
 * One project with two kehikot, "Build" and "Review", each with the agent modules Alpha and Beta on it, wired as the
 * host wires them: which kehikko a start is about (`kehikkoAtIn`), who does it there (`taskAgentOn` over `agentsOnIn`,
 * which reads that kehikko's own settings), and who is handed news to a place (`takesNewsAt`, as `server.ts` gives it
 * to `AgentMessages`). Only the agent modules' manifests are stood in for: Alpha and Beta are the agent modules.
 */
export class TwoKehikot implements World {
  readonly folder = realpathSync(mkdtempSync(join(tmpdir(), 'primary-')))
  readonly db: Database = open(join(this.folder, 'frame.sqlite'))
  readonly project: number
  readonly root: string
  readonly spaces = new SpaceKehikot(this.db)
  readonly kehikot = new Map<string, Canvas>()
  readonly kept = new Map<string, unknown>()
  readonly messages: AgentMessages
  /** The kehikot my page has open, by id (`Openness.every`). */
  shown: number[] = []
  readonly kehikkoAt = kehikkoAtIn(this.db, () => this.spaces.all(), () => this.shown)
  readonly deps: TaskAgentDeps

  constructor() {
    const added = addProject(this.db, mkdtempSync(join(this.folder, 'project-')), 'project')
    if (!added.ok) throw new Error(added.why)
    this.project = added.project.id
    this.root = added.project.path
    const agentModulesOf = (canvas: Canvas) => [...new Set(canvas.placements.map((one) => one.i))].filter((id) => id in NAMES)
    this.deps = {
      providers: (service) => (service === AGENT_TASKS ? [ALPHA, BETA].map((module) => ({ module, name: NAMES[module]!, placed: null, descriptor: {} }) as unknown as ServiceProvider) : []),
      agentsOn: agentsOnIn(this.db, agentModulesOf, (id) => NAMES[id] ?? id),
    }
    const agentsOn = (project: number, key: string) => {
      const canvas = listCanvases(this.db).find((one) => one.project === project && one.key === key)
      return canvas ? agentModulesOf(canvas) : []
    }
    this.messages = new AgentMessages(this.db, undefined, (project, reader) => takesNewsAt(this.db, project, reader.kehikko, reader.module, agentsOn))
  }

  /** A kehikko with Alpha and Beta placed on it. */
  kehikko(name: string): void {
    const made = createCanvas(this.db, name, this.project)
    const placements = [ALPHA, BETA].map((i, n) => ({ i, x: n * 6, y: 0, w: 6, h: 8 }) as unknown as PlacementInput)
    this.kehikot.set(name, editCanvas(this.db, made.id, { placements }) ?? made)
  }

  key(name: string): string {
    return this.kehikot.get(name)!.key!
  }

  /** I choose a kehikko's primary agent in its settings. */
  choose(kehikko: string, module: string): void {
    const done = editKehikkoSettings(this.db, this.project, this.key(kehikko), { primary: module }, [ALPHA, BETA])
    if (!done.ok) throw new Error(done.why)
  }

  /** Who a start on that kehikko goes to: its name, or the names offered when I am asked. */
  startOn(key: string | null): string {
    const picked = taskAgentOn(this.deps, this.project, this.root, key)
    return picked?.agent ? picked.agent.name : `asked: ${(picked?.choose ?? []).map((one) => one.name).join(', ')}`
  }

  /** A start I press on a kehikko (a module's Start, or an Inbox item's offer): about the kehikko I am on. */
  pressStart(kehikko: string): string {
    return this.startOn(this.kehikkoAt(this.project, this.key(kehikko))?.key ?? null)
  }

  /** A start in a space (a parent's start_in_space, Plan sub-spaces): about the space's own kehikko. */
  startIn(space: string[]): string {
    return this.startOn(this.kehikkoAt(this.project, null, space)?.key ?? null)
  }

  /** Where an item adopted into a space while I am on a kehikko places its conversations (`Adoption.adopt`). */
  adoptOn(space: string[], kehikko: string): string | null {
    return this.kehikkoAt(this.project, null, space, this.key(kehikko))?.name ?? null
  }

  reader(module: string, kehikko: string): Reader {
    return { module, session: `${module}@${kehikko}`, epic: 'auth', parts: [], kehikko: this.key(kehikko), space: ['auth'] }
  }

  problems(): string[] {
    return []
  }

  async end(): Promise<void> {
    this.db.close()
    rmSync(this.folder, { recursive: true, force: true })
  }
}


export const primary = async (): Promise<TwoKehikot> => new TwoKehikot()
