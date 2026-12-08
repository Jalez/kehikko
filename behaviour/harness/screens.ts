/**
 * What a scenario speaks through: the person, an agent, and someone else — never a route or a selector.
 *
 * - `Person` is what the person's page sends when they press something (the page's own origin, so the host's
 *   `PAGE_ONLY` rule takes it as theirs), and what the page reads to draw the picker, the Inbox and the bar.
 * - `Agent` is one conversation at the host's MCP door, in any of the agent modules (the door is the same for
 *   all of them): it calls tools and reads their answers.
 * - `Stranger` is a request from anywhere else — another origin, no page — for what only the person may do.
 *
 * A space is named the way the person names it, by its path of names from Root (`Space`); these objects turn
 * that into ids. Every request goes through `Host.fetch`, so a 500 behind any step fails the scenario.
 */
import { expect } from 'bun:test'
import { skillPath } from 'kehikot-module-protocol'

import type { Host } from './host.ts'

/** A space by its path of ids from Root; `[]` is Root itself. */
export type Path = readonly string[]

export interface TreeNode {
  id: string
  name: string
  children: TreeNode[]
}

const JSON_HEADERS = { 'content-type': 'application/json' }

async function body(response: Response): Promise<any> {
  const text = await response.text()
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/** The tree as the picker gets it: the project's spaces, Root being the project itself. */
export function nodeAt(tree: readonly TreeNode[], path: Path): TreeNode | null {
  let level = tree
  let node: TreeNode | null = null
  for (const id of path) {
    node = level.find((one) => one.id === id) ?? null
    if (!node) return null
    level = node.children
  }
  return node
}

/** Where a space with this id is in the tree, or null. */
export function pathOf(tree: readonly TreeNode[], id: string, above: string[] = []): string[] | null {
  for (const node of tree) {
    if (node.id === id) return [...above, id]
    const below = pathOf(node.children, id, [...above, node.id])
    if (below) return below
  }
  return null
}

export class Person {
  constructor(private readonly host: Host) {}

  private send(method: string, path: string, payload: unknown): Promise<Response> {
    return this.host.fetch(path, { method, headers: { ...JSON_HEADERS, origin: this.host.pageOrigin }, body: JSON.stringify(payload) })
  }

  /** The project the app opened on: the one the host was seeded with. */
  async project(): Promise<{ id: number; name: string; path: string }> {
    const listed = await body(await this.host.fetch('/host/projects'))
    const found = (listed.projects as { id: number; name: string; path: string }[]).find((one) => one.path === this.host.project)
    if (!found) throw new Error('the scenario’s project is not in the app')
    return found
  }

  /** The tree of spaces the picker shows (Root's children). */
  async spaces(): Promise<TreeNode[]> {
    const project = await this.project()
    return (await body(await this.host.fetch(`/host/epics?project=${project.id}`))).spaces as TreeNode[]
  }

  /** The spaces under Deleted, newest first. */
  async deleted(): Promise<{ path: string[]; name: string }[]> {
    const project = await this.project()
    return (await body(await this.host.fetch(`/host/spaces/deleted?project=${project.id}`))).deleted
  }

  /** "Restore" on a deleted space. */
  async restore(path: Path): Promise<void> {
    const project = await this.project()
    const done = await body(await this.send('POST', '/host/spaces/restore', { project: project.id, path }))
    expect(done.outcome).toBe('changed')
  }

  /** The kehikko each space uses, by the space's path key (`''` is Root): the kehikko's name. */
  async kehikkoOf(path: Path): Promise<string | null> {
    const project = await this.project()
    const remembered = (await body(await this.host.fetch('/host/space-kehikot'))).remembered?.[String(project.id)] ?? {}
    const key = remembered[path.join('/')]
    if (!key) return null
    return (await this.kehikot()).find((one) => one.key === key)?.name ?? null
  }

  /** The project's kehikot: id, key and name. */
  async kehikot(): Promise<{ id: number; key: string; name: string }[]> {
    const project = await this.project()
    return ((await body(await this.host.fetch('/host/canvases'))).canvases as { id: number; key: string; name: string; project: number }[]).filter((one) => one.project === project.id)
  }

  /** A new kehikko in the project, made from the kehikko menu. */
  async newKehikko(name: string): Promise<void> {
    const project = await this.project()
    const made = await this.send('POST', '/host/canvases', { name, project: project.id, placements: [] })
    expect(made.ok).toBe(true)
  }

  /** In a space, the kehikko menu: use this kehikko here instead. */
  async useKehikko(path: Path, name: string): Promise<void> {
    const project = await this.project()
    const kehikko = (await this.kehikot()).find((one) => one.name === name)
    if (!kehikko) throw new Error(`the project has no kehikko ${name}`)
    const done = await body(await this.send('POST', '/host/space-kehikot', { project: project.id, space: path.join('/'), kehikko: kehikko.key }))
    expect(done.ok).toBe(true)
  }

  /** How the person set up a module's container in a space (its filters), as the container keeps it. */
  async setUpContainer(path: Path, module: string, filters: Record<string, string>): Promise<void> {
    const project = await this.project()
    const done = await body(await this.send('POST', '/host/instance-view', { project: project.id, space: path, module, view: { filters } }))
    expect(done.ok).toBe(true)
  }

  /** The filters a module's container in a space has, whatever kehikko shows it; null when it was never set up there. */
  async containerSetUp(path: Path, module: string): Promise<Record<string, unknown> | null> {
    const project = await this.project()
    const presences = (await body(await this.host.fetch('/host/modules'))).presences as { id: string; instances?: Record<string, { view: { filters: Record<string, unknown> } | null }> }[]
    const presence = presences.find((one) => one.id === module)
    if (!presence) throw new Error(`${module} is not in the module list`)
    return presence.instances?.[`${project.id}|${path.join('/')}`]?.view?.filters ?? null
  }

  /** The modules in the module list, by id. */
  async modules(): Promise<string[]> {
    return ((await body(await this.host.fetch('/host/modules'))).presences as { id: string }[]).map((one) => one.id)
  }

  /** Uninstall, from a module's row in the module list. */
  async uninstall(module: string): Promise<void> {
    const done = await body(await this.send('POST', '/host/uninstall', { module }))
    expect(done.ok).toBe(true)
  }

  inbox(): Inbox {
    return new Inbox(this.host, this)
  }
}

export interface InboxItem {
  module: string
  id: string
  state: string
  label: string
  seen: number | null
  dismissed: number | null
}

/** The Inbox panel: what modules said, and the person's acts on it. */
export class Inbox {
  constructor(
    private readonly host: Host,
    private readonly person: Person,
  ) {}

  private async act(what: string, module: string, id: string): Promise<void> {
    const project = await this.person.project()
    const done = await body(
      await this.host.fetch('/host/inbox/act', { method: 'POST', headers: { ...JSON_HEADERS, origin: this.host.pageOrigin }, body: JSON.stringify({ project: project.id, do: what, keys: [{ module, id }] }) }),
    )
    expect(done.ok).toBe(true)
    expect(done.changed).toBe(1)
  }

  /** What a module's page tells the Inbox: its whole list. */
  async moduleSays(module: string, name: string, items: { id: string; state: 'attention' | 'working' | 'done'; label: string }[]): Promise<void> {
    const project = await this.person.project()
    const done = await body(
      await this.host.fetch('/host/inbox/report', { method: 'POST', headers: { ...JSON_HEADERS, origin: this.host.pageOrigin }, body: JSON.stringify({ project: project.id, module, name, items }) }),
    )
    expect(done.ok).toBe(true)
  }

  async items(): Promise<InboxItem[]> {
    const project = await this.person.project()
    return (await body(await this.host.fetch(`/host/inbox?project=${project.id}`))).open as InboxItem[]
  }

  async item(label: string): Promise<InboxItem> {
    const found = (await this.items()).find((one) => one.label === label)
    if (!found) throw new Error(`the Inbox has no "${label}"`)
    return found
  }

  /** The person looked at a finished item. */
  async see(label: string): Promise<void> {
    const item = await this.item(label)
    await this.act('seen', item.module, item.id)
  }

  /** Dismiss on an item. */
  async dismiss(label: string): Promise<void> {
    const item = await this.item(label)
    await this.act('dismiss', item.module, item.id)
  }
}

/** A tool's answer: its text, and whether it was a refusal. */
export interface Answer {
  text: string
  failed: boolean
}

/** One agent conversation at the host's door. */
export class Agent {
  private session: string | null = null

  constructor(private readonly host: Host) {}

  private async post(payload: unknown): Promise<Response> {
    return this.host.fetch('/mcp', {
      method: 'POST',
      headers: { ...JSON_HEADERS, accept: 'application/json, text/event-stream', ...(this.session ? { 'mcp-session-id': this.session } : {}) },
      body: JSON.stringify(payload),
    })
  }

  /** The conversation connects, as every agent module's does. */
  async connect(): Promise<void> {
    const response = await this.post({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'behaviour', version: '1' } } })
    this.session = response.headers.get('mcp-session-id')
    if (!this.session) throw new Error('the door gave the conversation no session')
  }

  /** One tool call, and its answer. */
  async call(name: string, args: Record<string, unknown> = {}): Promise<Answer> {
    if (!this.session) await this.connect()
    const answered = await body(await this.post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }))
    if (!answered?.result) throw new Error(`${name} was not answered: ${JSON.stringify(answered).slice(0, 300)}`)
    return { text: (answered.result.content as { text: string }[]).map((one) => one.text).join('\n'), failed: answered.result.isError === true }
  }

  /** The same call, which must be done. */
  async must(name: string, args: Record<string, unknown> = {}): Promise<string> {
    const answer = await this.call(name, args)
    if (answer.failed) throw new Error(`${name} refused: ${answer.text}`)
    return answer.text
  }

  /** The text of one of the host's own skills, as an agent module installs it. */
  async skill(name: string): Promise<string> {
    const response = await this.host.fetch(skillPath(name))
    expect(response.status).toBe(200)
    return response.text()
  }
}

/** Anyone who is neither the person's page nor an agent at the door: another origin. */
export class Stranger {
  constructor(private readonly host: Host) {}

  async post(path: string, payload: unknown): Promise<{ status: number; said: string }> {
    const response = await this.host.fetch(path, { method: 'POST', headers: { ...JSON_HEADERS, origin: 'https://example.org' }, body: JSON.stringify(payload) })
    return { status: response.status, said: await response.text() }
  }
}
