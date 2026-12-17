import { expect } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_TASKS, type ServiceProvider } from 'kehikot-module-protocol'

import { agentsOnIn, kehikkoAtIn } from '../server/agents/kehikkoAgents.ts'
import { taskAgentOn, type TaskAgentDeps } from '../server/agents/taskAgent.ts'
import { AgentMessages, type Reader } from '../server/messages/agentMessages.ts'
import { createCanvas, editCanvas, listCanvases, open, type Canvas, type PlacementInput } from '../server/projects/canvases.ts'
import { editKehikkoSettings, takesNewsAt } from '../server/projects/kehikkoSettings.ts'
import { addProject } from '../server/projects/projects.ts'
import { SpaceKehikot } from '../server/projects/spaceKehikot.ts'
import { and, feature, given, then, when, type World } from './dsl.ts'

const ALPHA = 'kehikot.alpha'
const BETA = 'kehikot.beta'
const NAMES: Record<string, string> = { [ALPHA]: 'Alpha', [BETA]: 'Beta' }

/**
 * One project with two kehikot, "Build" and "Review", each with the agent modules Alpha and Beta on it, wired as the
 * host wires them: which kehikko a start is about (`kehikkoAtIn`), who does it there (`taskAgentOn` over `agentsOnIn`,
 * which reads that kehikko's own settings), and who is handed news to a place (`takesNewsAt`, as `server.ts` gives it
 * to `AgentMessages`). Only the agent modules' manifests are stood in for: Alpha and Beta are the agent modules.
 */
class TwoKehikot implements World {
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

feature(
  'Each kehikko has its own primary agent',
  {
    file: import.meta.path,
    about: [
      'When a kehikko has more than one agent on it, I choose which one is its primary: work started there and the news to that place go to it. Another kehikko of the same project keeps its own choice, or none.',
    ],
    world: async () => new TwoKehikot(),
  },
  ({ scenario }) => {
    const chosen = and<TwoKehikot>('Alpha is Build’s primary agent, and Beta is Review’s', (w) => {
      w.choose('Build', ALPHA)
      w.choose('Review', BETA)
    })
    const two = given<TwoKehikot>('a project with the kehikot Build and Review, each with the agents Alpha and Beta on it', (w) => {
      w.kehikko('Build')
      w.kehikko('Review')
    })
    const spaces = and<TwoKehikot>('the space Auth uses Review, and Billing uses Build', (w) => {
      w.spaces.remember(w.project, 'auth', w.key('Review'))
      w.spaces.remember(w.project, 'billing', w.key('Build'))
    })

    scenario('Each start and each piece of news goes to its own kehikko’s primary agent', { covers: ['UC-AGENT-4'] }, [
      two,
      chosen,
      spaces,
      then<TwoKehikot>('a start I press on Build goes to Alpha, and one on Review to Beta', (w) => {
        expect(w.pressStart('Build')).toBe('Alpha')
        expect(w.pressStart('Review')).toBe('Beta')
      }),
      and<TwoKehikot>('work started in Auth › Login goes to Beta, and in Billing › Invoices to Alpha', (w) => {
        expect(w.startIn(['auth', 'login'])).toBe('Beta')
        expect(w.startIn(['billing', 'invoices'])).toBe('Alpha')
      }),
      when<TwoKehikot>('a module tells every session in Auth some news', (w) => {
        const told = w.messages.tell(w.project, { module: 'kehikot.tracker', name: 'Tracker' }, { epic: 'auth', space: ['auth'] }, 'A pull request in Auth was merged.')
        expect(told.ok).toBe(true)
      }),
      then<TwoKehikot>('on Build only Alpha’s session is handed it, and on Review only Beta’s', (w) => {
        const handed = (module: string, kehikko: string) => w.messages.unread(w.project, w.reader(module, kehikko)).length > 0
        expect({ alphaOnBuild: handed(ALPHA, 'Build'), betaOnBuild: handed(BETA, 'Build'), alphaOnReview: handed(ALPHA, 'Review'), betaOnReview: handed(BETA, 'Review') }).toEqual({
          alphaOnBuild: true,
          betaOnBuild: false,
          alphaOnReview: false,
          betaOnReview: true,
        })
      }),
    ])

    scenario('A kehikko with no primary never borrows another kehikko’s', { covers: ['UC-AGENT-4'] }, [
      two,
      and<TwoKehikot>('Alpha is Build’s primary agent, and Review has none', (w) => w.choose('Build', ALPHA)),
      spaces,
      then<TwoKehikot>('a start I press on Review asks me which agent, Alpha or Beta', (w) => {
        expect(w.pressStart('Review')).toBe('asked: Alpha, Beta')
      }),
      and<TwoKehikot>('so does work started in Auth', (w) => {
        expect(w.startIn(['auth'])).toBe('asked: Alpha, Beta')
      }),
      and<TwoKehikot>('a start on Build still goes to Alpha', (w) => {
        expect(w.pressStart('Build')).toBe('Alpha')
      }),
    ])

    scenario('Work in a space no kehikko is remembered for goes to the primary of the kehikko I have open', { covers: ['UC-AGENT-4'] }, [
      two,
      chosen,
      and<TwoKehikot>('no space has a kehikko of its own yet, and my page has Review open', (w) => {
        w.shown = [w.kehikot.get('Review')!.id]
      }),
      then<TwoKehikot>('work started in Auth goes to Beta, Review’s primary, not to the project’s first kehikko’s', (w) => {
        expect(w.startIn(['auth'])).toBe('Beta')
      }),
    ])

    scenario('An item I adopt while on a kehikko brings its conversations to that kehikko', { covers: ['UC-AGENT-4', 'UC-TRACK-1'] }, [
      two,
      and<TwoKehikot>('no space has a kehikko of its own yet', () => {}),
      when<TwoKehikot>('I adopt an item into Auth while I am on Review', (w) => {
        w.kept.set('placed', w.adoptOn(['auth'], 'Review'))
      }),
      then<TwoKehikot>('its conversations are placed on Review, not on the project’s first kehikko', (w) => {
        expect(w.kept.get('placed')).toBe('Review')
      }),
      when<TwoKehikot>('Auth uses Build, and I adopt another while on Review', (w) => {
        w.spaces.remember(w.project, 'auth', w.key('Build'))
        w.kept.set('placed', w.adoptOn(['auth'], 'Review'))
      }),
      then<TwoKehikot>('they are placed on Build, the kehikko Auth shows', (w) => {
        expect(w.kept.get('placed')).toBe('Build')
      }),
    ])
  },
)
