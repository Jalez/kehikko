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
import { kehikkoOfSpace } from '../../src/shared/spaceKehikot.ts'
import { expect } from 'bun:test'
import { skillPath } from 'kehikot-module-protocol'

import { subSpacesControl, type ParentsView, type SubSpacesControl } from '../../src/shared/orchestrator.ts'

import type { Host } from './host.ts'
import { mcpAnswer } from './mcpAnswer.ts'

/** A space by its path of ids from Root; `[]` is Root itself. */
export type Path = readonly string[]

export interface TreeNode {
  id: string
  name: string
  children: TreeNode[]
}

export const JSON_HEADERS = { 'content-type': 'application/json' }

/** A host answer's JSON, whose fields each read names; a body that is not JSON comes as `{ text }`. */
async function body(response: Response): Promise<Record<string, unknown>> {
  const text = await response.text()
  try {
    return JSON.parse(text)
  } catch {
    return { text }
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

  /** The project list, as the page reads it: each project's name, folder and whether its folder is gone. */
  async projects(): Promise<{ id: number; name: string; path: string; missing: boolean }[]> {
    const response = await this.host.fetch('/host/projects', { headers: { origin: this.host.pageOrigin } })
    return (await body(response)).projects as { id: number; name: string; path: string; missing: boolean }[]
  }

  /** "Add project…" with a folder picked. */
  async addProject(path: string): Promise<void> {
    const added = await this.send('POST', '/host/projects', { path })
    expect(added.status, JSON.stringify(await body(added.clone()))).toBe(201)
  }

  /** The page opens a project: it shows that project's first kehikko and says so to the host, as every page does. */
  async openProject(path: string): Promise<{ id: number; name: string }> {
    const project = (await this.projects()).find((one) => one.path === path)
    if (!project) throw new Error(`no project at ${path}`)
    const kehikko = ((await body(await this.host.fetch('/host/canvases'))).canvases as { id: number; name: string; project: number }[]).find((one) => one.project === project.id)
    if (!kehikko) throw new Error(`${project.name} has no kehikko`)
    const said = await body(await this.send('POST', '/host/open', { page: 'the-persons-page', kehikko: kehikko.id }))
    expect(said.ok).toBe(true)
    return kehikko
  }

  async rectangles(): Promise<{ i: string; x: number; y: number; w: number; h: number }[]> {
    const project = await this.project()
    const { canvases } = await body(await this.host.fetch('/host/canvases'))
    const mine = (canvases as { project: number; placements: { i: string; x: number; y: number; w: number; h: number }[] }[]).find((c) => c.project === project.id)
    return mine?.placements ?? []
  }

  /**
   * The containers on my project's kehikko, as the page stores them after a drop, a drag or a resize: every placement,
   * whole. A container not given is taken off.
   */
  async arrange(placements: ({ i: string; x: number; y: number; w: number; h: number } & Record<string, unknown>)[]): Promise<void> {
    const project = await this.project()
    const kehikko = (await this.kehikot()).find((one) => one.project === project.id)
    if (!kehikko) throw new Error(`${project.name} has no kehikko`)
    const done = await this.send('PATCH', `/host/canvases/${kehikko.id}`, { placements })
    expect(done.status, await done.clone().text()).toBe(200)
  }

  /** "Restart module" in a container's menu: the answer, done or why not. */
  async restartModule(module: string): Promise<{ ok: boolean; why?: string }> {
    return (await body(await this.send('POST', '/host/restart-module', { module }))) as { ok: boolean; why?: string }
  }

  /** A module's row in the module list: whether it answers, and its line. */
  async moduleRow(module: string): Promise<{ condition: string; reached: boolean; line: string }> {
    const presences = (await body(await this.host.fetch('/host/modules'))).presences as { id: string; condition: string; reached: boolean; line: string }[]
    const row = presences.find((one) => one.id === module)
    if (!row) throw new Error(`${module} is not in the module list`)
    return row
  }

  /** The milestones in the host's startup diagnostics, read as the page. */
  async startupSteps(): Promise<string[]> {
    const response = await this.host.fetch('/host/startup', { headers: { origin: this.host.pageOrigin } })
    const { steps } = await body(response) as { steps: { step: string }[] }
    return steps.map(({ step }) => step)
  }

  /** "Record performance" in Settings › About › Diagnostics, waited for: the folder and its summary. */
  async recordPerformance(seconds: number): Promise<{ state: string; dir: string; summary: string }> {
    const said = await body(await this.send('POST', '/host/perf/record', { seconds, wait: true }))
    expect(said.ok, JSON.stringify(said)).toBe(true)
    return said as unknown as { state: string; dir: string; summary: string }
  }

  /** "Send feedback" in a module's menu: the answer, the issue filed or why not. */
  async sendFeedback(module: string, title: string, text: string, kehikko: string | null, space: string | null): Promise<Record<string, unknown>> {
    return body(await this.send('POST', '/host/feedback', { module, title, body: text, kehikko, space }))
  }

  /** "Your feedback" on a module: the issues this person filed in its repository. */
  async feedbackOn(module: string): Promise<{ repo: string; items: { title: string; status: string; url: string }[] }> {
    return (await body(await this.host.fetch(`/host/feedback?module=${encodeURIComponent(module)}`))) as { repo: string; items: { title: string; status: string; url: string }[] }
  }

  /** The tree of spaces the picker shows (Root's children). */
  async spaces(): Promise<TreeNode[]> {
    const project = await this.project()
    return (await body(await this.host.fetch(`/host/epics?project=${project.id}`))).spaces as TreeNode[]
  }

  /** The spaces under Deleted, newest first. */
  async deleted(): Promise<{ path: string[]; name: string }[]> {
    const project = await this.project()
    return (await body(await this.host.fetch(`/host/spaces/deleted?project=${project.id}`))).deleted as { path: string[]; name: string }[]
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
    /* The rule the page and the server keep: its own, else the nearest space above it with one. */
    const remembered = ((await body(await this.host.fetch('/host/space-kehikot'))).remembered ?? {}) as Readonly<Record<string, Readonly<Record<string, string>>>>
    return kehikkoOfSpace(remembered, project.id, path.join('/'), await this.kehikot())?.name ?? null
  }

  /** The project's kehikot: id, key and name. */
  async kehikot(): Promise<{ id: number; key: string; name: string; project: number }[]> {
    const project = await this.project()
    return ((await body(await this.host.fetch('/host/canvases'))).canvases as { id: number; key: string; name: string; project: number }[]).filter((one) => one.project === project.id)
  }

  /** A new kehikko in the project, made from the kehikko menu. */
  async newKehikko(name: string): Promise<void> {
    const project = await this.project()
    const made = await this.send('POST', '/host/canvases', { name, project: project.id, placements: [] })
    expect(made.ok).toBe(true)
  }

  /** The Pin button, at a space with the kehikko named: as pressing it there pins the place. */
  async pin(path: Path, kehikkoName: string): Promise<void> {
    const project = await this.project()
    const kehikko = (await this.kehikot()).find((one) => one.name === kehikkoName)
    if (!kehikko) throw new Error(`the project has no kehikko ${kehikkoName}`)
    const target = path.length
      ? { project: project.id, kehikko: kehikko.key, epic: path[0], scope: 'epic', parts: path.slice(1, 2), ...(path.length > 2 ? { space: path } : {}) }
      : { project: project.id, kehikko: kehikko.key, epic: null, scope: 'project', parts: [] }
    const done = await this.send('POST', '/host/pinned-places', { pin: target })
    if (!done.ok) throw new Error(`the place was not pinned: ${done.status} ${await done.text()}`)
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
  /** What a module's page reads of its messages (`messages.mine`), as the page relays its call. */
  async modulesMail(module: string): Promise<{ messages: { body: string }[]; ended: { module: string; session: string; at: string }[] }> {
    const project = await this.project()
    const read = await body(await this.host.fetch('/host/call', { method: 'POST', headers: { ...JSON_HEADERS, origin: this.host.pageOrigin }, body: JSON.stringify({ module, method: 'messages.mine', params: {}, project: project.id }) }))
    expect(read.ok, JSON.stringify(read)).toBe(true)
    return read.data as { messages: { body: string }[]; ended: { module: string; session: string; at: string }[] }
  }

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

  /** The control for a space's sub-spaces in its header (`[]`: Root). */
  subSpaces(path: Path): SubSpaces {
    return new SubSpaces(this.host, this, path)
  }

  /** @internal What the page sends; for the screen objects. */
  post(path: string, payload: unknown): Promise<Response> {
    return this.send('POST', path, payload)
  }
}

/** A space's header control for its sub-spaces: read as the page draws it (`subSpacesControl`), and pressed. */
export class SubSpaces {
  constructor(
    private readonly host: Host,
    private readonly person: Person,
    private readonly path: Path,
  ) {}

  private async view(): Promise<{ project: number; view: ParentsView }> {
    const project = await this.person.project()
    const read = await body(await this.host.fetch(`/host/orchestrator?project=${project.id}`))
    expect(read.ok).toBe(true)
    return { project: project.id, view: read.parents as ParentsView }
  }

  private async line() {
    const { project, view } = await this.view()
    const line = view.parents.find((one) => one.ids.join('/') === this.path.join('/'))
    expect(line, `the header of ${this.path.join('/') || 'Root'} has no control for sub-spaces`).toBeDefined()
    return { project, view, line: line! }
  }

  /** What the header shows: Start sub-spaces (pressable or not) or Stop. */
  async shows(): Promise<SubSpacesControl> {
    const { view, line } = await this.line()
    return subSpacesControl(line, view.never)
  }

  async pressStart(): Promise<string> {
    const { project } = await this.line()
    const done = await body(await this.person.post('/host/orchestrator/start', { project, space: [...this.path] }))
    expect(done.ok, done.why as string | undefined).toBe(true)
    return done.said as string
  }

  async pressStop(): Promise<void> {
    const { project, line } = await this.line()
    expect(line.id).not.toBeNull()
    const done = await body(await this.person.post('/host/orchestrator/stop', { project, parent: line.id }))
    expect(done.ok, done.why as string | undefined).toBe(true)
  }

  /** The person's switch of its running (the Map, the space menu). */
  async switchOff(): Promise<void> {
    const project = await this.person.project()
    const done = await body(await this.person.post('/host/orchestrator/switch', { project: project.id, space: [...this.path], off: true }))
    expect(done.ok, done.why as string | undefined).toBe(true)
  }
}

export interface InboxItem {
  session?: string
  writeTo?: { module: string; session: string }
  module: string
  id: string
  state: string
  label: string
  seen: number | null
  dismissed: number | null
  priority?: string
  place?: { space?: string[] }
  entered?: number
  closed?: number | null
  answered?: { entered: number }
  named?: { id: string }
}

/** The Inbox panel: what modules said, and the person's acts on it. */
export class Inbox {
  constructor(
    private readonly host: Host,
    private readonly person: Person,
  ) {}

  private async act(what: string, module: string, id: string, item?: InboxItem): Promise<void> {
    const project = await this.person.project()
    const done = await body(
      await this.host.fetch('/host/inbox/act', { method: 'POST', headers: { ...JSON_HEADERS, origin: this.host.pageOrigin }, body: JSON.stringify({ project: project.id, do: what, keys: [{ module, id, entered: item?.entered, state: item?.state, session: item?.session ?? null }] }) }),
    )
    expect(done.ok).toBe(true)
    expect(done.changed).toBe(1)
  }

  /** What a module's page tells the Inbox: its whole list. */
  async moduleSays(module: string, name: string, items: { id: string; state: 'attention' | 'working' | 'done'; label: string; session?: string; event?: string; since?: number; place?: { space: [] } | { epic: string; parts?: string[]; space: string[] }; question?: { text: string; choices?: string[]; to: { module: string; session: string } } }[]): Promise<void> {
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

  /** A press on one of the choices of a question of Kehikot's own, on the line as drawn: its words back, or why not. */
  async press(module: string, id: string, choice: number, entered: number): Promise<{ ok: boolean; said?: string; why?: string }> {
    const project = await this.person.project()
    const done = await body(
      await this.host.fetch('/host/inbox/answer', { method: 'POST', headers: { ...JSON_HEADERS, origin: this.host.pageOrigin }, body: JSON.stringify({ project: project.id, module, item: id, choice, entered, pressed: true }) }),
    )
    return done as { ok: boolean; said?: string; why?: string }
  }

  async sendWords(path: 'answer' | 'say', params: Record<string, unknown>, pressed = true): Promise<boolean> {
    const project = await this.person.project()
    const result = await body(await this.host.fetch('/host/inbox/' + path, {
      method: 'POST', headers: { ...JSON_HEADERS, origin: this.host.pageOrigin },
      body: JSON.stringify({ project: project.id, pressed, ...params }),
    }))
    return result.ok === true
  }

  /** The person looked at a finished item. */
  async see(label: string): Promise<void> {
    const item = await this.item(label)
    await this.act('seen', item.module, item.id)
  }

  /** Dismiss on an item. */
  async dismiss(label: string): Promise<void> {
    const item = await this.item(label)
    await this.act('dismiss', item.module, item.id, item)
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

  /** `token`: the place token its module was given, on its door's address — a conversation its module placed. */
  constructor(
    private readonly host: Host,
    private readonly token: string | null = null,
  ) {}

  private async post(payload: unknown): Promise<Response> {
    return this.host.fetch(this.token ? `/mcp?kehikot-place=${encodeURIComponent(this.token)}` : '/mcp', {
      method: 'POST',
      headers: { ...JSON_HEADERS, accept: 'application/json, text/event-stream', ...(this.session ? { 'mcp-session-id': this.session } : {}) },
      body: JSON.stringify(payload),
    })
  }

  /** The conversation connects, as every agent module's does. */
  private connected = false

  async connect(): Promise<void> {
    this.connected = true
    const response = await this.post({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'behaviour', version: '1' } } })
    this.session = response.headers.get('mcp-session-id')
    /* One with a token is placed by it on every call: the door binds it no session. */
    if (!this.session && !this.token) throw new Error('the door gave the conversation no session')
  }

  /** One tool call, and its answer. */
  async call(name: string, args: Record<string, unknown> = {}): Promise<Answer> {
    if (!this.session && !this.connected) await this.connect()
    const response = await this.post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
    const answered = mcpAnswer(await response.text(), 1, response.headers.get('content-type') ?? '')
    if (typeof answered === 'string' || !answered.result) throw new Error(`${name} was not answered: ${JSON.stringify(answered).slice(0, 300)}`)
    return { text: (answered.result.content ?? []).map((one) => one.text).join('\n'), failed: answered.result.isError === true }
  }

  /** The same call, which must be done. */
  async must(name: string, args: Record<string, unknown> = {}): Promise<string> {
    const answer = await this.call(name, args)
    if (answer.failed) throw new Error(`${name} refused: ${answer.text}`)
    return answer.text
  }

  /** One call of a tool of a module's own, at the module's door, with the key on its address. */
  async usesModule(module: string, key: string): Promise<void> {
    const response = await this.host.fetch(`/m/${module}/mcp?kehikot-place=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { ...JSON_HEADERS, accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'noop', arguments: {} } }),
    })
    expect(response.status).toBe(200)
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
