/**
 * The world one quick scenario runs in: a fresh host with its own data folder and project, the person, an
 * agent conversation and a stranger — and the spaces every space scenario starts from.
 */
import { expect } from 'bun:test'

import type { GherkinWorld as World } from 'kehikot-module-protocol/testing/gherkin'
import { Host } from './host.ts'
import { Agent, Person, Stranger, nodeAt, type Path, type TreeNode } from './screens.ts'

/**
 * The places a behaviour about spaces is said at: Root, a space at depth 1, and one three deep. The same steps
 * run at each (the recursive rule): `space` is how the person names it, `name` its own name, `path` its ids.
 */
export const AT_EVERY_DEPTH = [
  { space: 'Root', name: 'Root', path: [] as Path, depth: 0 },
  { space: 'Auth', name: 'Auth', path: ['auth'] as Path, depth: 1 },
  { space: 'Auth › Login › Errors', name: 'Errors', path: ['auth', 'login', 'errors'] as Path, depth: 3 },
] as const

/** The same, without Root: for what Root, the project's own space, is the one exception to. */
export const BELOW_ROOT = AT_EVERY_DEPTH.filter((one) => one.depth > 0)

/** The tree every space scenario starts from, said once: Root › Auth › Login › Errors, and Root › Billing › Invoices › Overdue. */
export const STARTING_TREE = 'Auth › Login › Errors and Billing › Invoices › Overdue'

/** Root › Auth › Login › Errors and Root › Billing › Invoices › Overdue, made the way an agent makes spaces. */
export async function makeStartingTree(agent: Agent, project: string): Promise<void> {
  for (const [parent, name, summary] of [
    [[], 'Auth', 'Who people are and what they may do'],
    [['auth'], 'Login', 'Signs people in'],
    [['auth', 'login'], 'Errors', 'What a failed sign-in says'],
    [[], 'Billing', 'Charging people for it'],
    [['billing'], 'Invoices', 'Invoices sent to customers'],
    [['billing', 'invoices'], 'Overdue', 'Reminders for unpaid invoices'],
  ] as const) {
    /* Each with a new kehikko of its own (`{}`), so a scenario can tell them apart. */
    await agent.must('edit_space', { project, create: { parent, name, summary, kehikko: {} } })
  }
}

export class Kehikot implements World {
  readonly host: Host
  readonly person: Person
  readonly agent: Agent
  readonly stranger: Stranger
  /** Whatever a scenario keeps between its steps. */
  readonly kept = new Map<string, unknown>()

  constructor(host: Host) {
    this.host = host
    this.person = new Person(host)
    this.agent = new Agent(host)
    this.stranger = new Stranger(host)
  }

  static open(scenario: string): Promise<Kehikot> {
    return Kehikot.openAs(Kehikot, scenario)
  }

  /** The same world with something beside it: a class that adds to this one. */
  static async openAs<W extends Kehikot>(World: new (host: Host) => W, scenario: string): Promise<W> {
    const host = new Host(scenario)
    await host.start()
    return new World(host)
  }

  /** The starting tree (`makeStartingTree`). */
  startingTree(): Promise<void> {
    return makeStartingTree(this.agent, this.host.project)
  }

  /** The node at a path, which must be there. */
  async node(path: Path): Promise<TreeNode> {
    const tree = await this.person.spaces()
    if (!path.length) return { id: '', name: 'Root', children: tree }
    const node = nodeAt(tree, path)
    expect(node, `no space at ${path.join('/')}`).not.toBeNull()
    return node!
  }

  problems(): string[] {
    return this.host.problems()
  }

  async end(): Promise<void> {
    await this.host.stop()
  }
}

/** The world a `@world:kehikot` feature plays in. */
export const kehikot = (scenario: string) => Kehikot.open(scenario)
