import {
  LIMITS,
  SHARES_MEANS,
  SPACE_STATE_WORDS,
  doorSpace,
  findSpace,
  linkKey,
  linkRefusal,
  sharesOf,
  spaceSaid,
  type SpaceLinkBy,
  type SpaceLinkKind,
  type SpaceNode,
} from 'kehikot-module-protocol'

import { eachNode, nodeKey, type MapEdge, type MapNode, type MapRead } from '../../../src/shared/map.ts'
import { MAP_AND_FLOWS_OFF, mapAndFlowsOn } from '../../projects/mapSetting.ts'
import type { Canvas } from '../../projects/canvases.ts'
import { LinkMarks } from '../../projects/linkMarks.ts'
import { projectById, type Project } from '../../projects/projects.ts'
import { editSpaceLinks, readSpaceLinks } from '../../projects/spaceLinks.ts'
import { plansOf, readMap } from '../../projects/spacesMap.ts'
import { LINKS_PER_PROJECT_DAY, LINKS_PER_SESSION_HOUR } from '../../answers/spaceMap.ts'
import { spaceTree } from '../../projects/spaces.ts'
import type { Answer, Door } from '../door.ts'
import { KEHIKKO_PROPERTY } from '../params.ts'
import { kehikkoTool } from '../tool.ts'
import { missingSaid, roster } from '../words.ts'

/**
 * The Spaces Map on the host's door (protocol 2.121.0, notes 13), for every agent module alike: `read_map` reads it,
 * `link_spaces` adds or takes back one link between two spaces. The links file's one writer is `editSpaceLinks`;
 * what may be linked is the protocol's `linkRefusal`, with the plans' order and steps from `plansOf`. In a project
 * with Map and flows off, both answer `MAP_AND_FLOWS_OFF` and change nothing.
 */

/* How many links one conversation may change in an hour, and one project in a day: one count with `spaces.link` (`spaceMap.ts`). */
export { LINKS_PER_PROJECT_DAY, LINKS_PER_SESSION_HOUR }
const HOUR = 3_600_000
const DAY = 24 * HOUR

/** Who an agent's link is signed as when the conversation came through no module (an MCP client of its own). */
export const AGENT_WITHOUT_MODULE: SpaceLinkBy = { module: 'kehikot.door', name: 'An agent' }

const SPACE_ARG = {
  type: ['array', 'string'],
  items: { type: 'string' },
  description: 'A space at any depth: its path of ids from the top (["auth", "login"] or "auth/login"), or one id when it names one space. read_canvas and read_map print them.',
}

export const readMapTool = kehikkoTool({
  name: 'read_map',
  schema: {
    description:
      'Read the Spaces Map of a project: its spaces, the state each is in (needs you, working, blocked, ready, idle, done), '
      + 'the steps of a plan that have no space yet, and the edges between them — blocks (the later waits until the earlier is '
      + 'done) and shares — with whose each is (the person’s, or the agent module that made it) and where it comes from (a link, '
      + 'or the plan’s own order, which is changed in the plan). '
      + `${SHARES_MEANS} Sibling sub-spaces share without a link. Read-only. spaces: the top-level spaces to work out in full `
      + '(their steps’ turns), at most 8; left out, the place’s own. only: needs-me, blocked or not-done narrows what is listed.',
    annotations: { title: 'Read the Spaces Map', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        ...KEHIKKO_PROPERTY,
        spaces: { type: 'array', items: { type: 'array', items: { type: 'string' } }, description: 'Top-level spaces to unfold, each as a path ([["auth"], ["ci"]]); only the first id of each counts.' },
        unfold: { type: 'boolean', description: 'true: unfold every top-level space (at most 8).' },
        only: { type: 'string', enum: ['needs-me', 'blocked', 'not-done'] },
      },
      required: [],
    },
  },
  run: ({ door, canvas, placed }, args) => readMapAt(door, canvas, args, placed()?.here?.space ?? null),
})

export const linkSpacesTool = kehikkoTool({
  name: 'link_spaces',
  schema: {
    description:
      'Link two spaces of a project, or take back a link an agent made: kind blocks (from blocks to: to waits until from is '
      + `done) or shares (no direction). ${SHARES_MEANS} Sibling sub-spaces share already, without a link. The order of the `
      + 'steps of one plan is that plan’s: change it with the module that keeps the plan, never here. Refused, in words: a loop '
      + '(named), a space and one it holds or is held by, the same link again, a space that is not there, a link the person made '
      + `(only they remove it), and more than ${LINKS_PER_SESSION_HOUR} changes by one conversation in an hour. Every link an agent `
      + 'makes is marked on the person’s Map with Take back. why: one line the person reads beside the mark.',
    annotations: { title: 'Link two spaces', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        ...KEHIKKO_PROPERTY,
        from: SPACE_ARG,
        to: SPACE_ARG,
        kind: { type: 'string', enum: ['blocks', 'shares'] },
        remove: { type: 'boolean', description: 'true: take back this link (an agent’s only).' },
        stacked: {
          type: 'boolean',
          description:
            'blocks only. true: "start on an unmerged branch" — once the blocker’s run finished its turn and its change is open, the next step may start '
            + 'with its worktree based on the blocker’s branch instead of waiting for the merge (never rebased by Kehikot). false: wait for the merge (the default). '
            + 'Given for a blocks link that is there already, it sets only this.',
        },
        why: { type: 'string', description: `Why, in one line of at most ${LIMITS.SPACE_LINK_WHY} characters.` },
      },
      required: ['from', 'to', 'kind'],
    },
  },
  run: ({ door, canvas }, args) => linkSpacesAt(door, canvas, args),
})

/** The project a kehikko stands in, or the refusal. */
function projectOf(door: Door, canvas: Canvas): { project: Project } | { answer: Answer } {
  const project = canvas.project === null ? null : projectById(door.db, canvas.project)
  if (!project) return { answer: { text: `kehikko ${canvas.id} (${canvas.name}) is in no project, so it has no spaces. Pass project (a project’s folder, name or id).\n\n${roster(door.db)}`, failed: true } }
  if (project.missing) return { answer: { text: missingSaid(project), failed: true } }
  return { project }
}

/** Module names as the sweep last read them, for the plan a step is of and whose a link is. */
async function namesOf(door: Door): Promise<(module: string) => string> {
  const seen = await door.seen().catch(() => [])
  return (module) => seen.find((one) => one.id === module)?.name ?? module
}

/** A space argument, resolved against the tree: its path, or why not in words. */
function spaceArg(tree: readonly SpaceNode[], raw: unknown): { ok: true; ids: string[] } | { ok: false; why: string } {
  const asked = doorSpace({ space: raw })
  if (!asked) return { ok: false, why: 'A space is named by its path of ids (["auth", "login"] or "auth/login"), or by one id.' }
  const found = findSpace(tree, asked)
  return found.ok ? { ok: true, ids: found.path.map((step) => step.id) } : { ok: false, why: found.why }
}

/** Whether this conversation, or this project, changed too many links lately: the words, or null. */
function paced(door: Door, project: Project, session: string): string | null {
  const paces = door.links
  if (!paces) return null
  const now = door.now?.() ?? Date.now()
  const mine = (paces.get(`session:${session}`) ?? []).filter((at) => now - at < HOUR)
  const ours = (paces.get(`project:${project.id}`) ?? []).filter((at) => now - at < DAY)
  if (mine.length >= LINKS_PER_SESSION_HOUR) return `You changed ${LINKS_PER_SESSION_HOUR} links in the last hour; ask the person before more.`
  if (ours.length >= LINKS_PER_PROJECT_DAY) return `Agents changed ${LINKS_PER_PROJECT_DAY} links in this project today; ask the person before more.`
  return null
}

function counted(door: Door, project: Project, session: string): void {
  const paces = door.links
  if (!paces) return
  const now = door.now?.() ?? Date.now()
  for (const key of [`session:${session}`, `project:${project.id}`]) paces.set(key, [...(paces.get(key) ?? []).filter((at) => now - at < DAY), now])
}

async function linkSpacesAt(door: Door, canvas: Canvas, args: Record<string, unknown>): Promise<Answer> {
  const got = projectOf(door, canvas)
  if ('answer' in got) return got.answer
  const { project } = got
  if (!mapAndFlowsOn(project.path)) return { text: MAP_AND_FLOWS_OFF, failed: true }
  const kind = args.kind
  if (kind !== 'blocks' && kind !== 'shares') return { text: 'kind is blocks or shares. Nothing was linked.', failed: true }
  const why = typeof args.why === 'string' ? args.why.replace(/\s+/g, ' ').trim() : ''
  if (why.length > LIMITS.SPACE_LINK_WHY) return { text: `why is one line of at most ${LIMITS.SPACE_LINK_WHY} characters. Nothing was linked.`, failed: true }
  const tree = spaceTree(project.path)
  const from = spaceArg(tree, args.from)
  if (!from.ok) return { text: `${from.why} Nothing was linked.`, failed: true }
  const to = spaceArg(tree, args.to)
  if (!to.ok) return { text: `${to.why} Nothing was linked.`, failed: true }
  const read = readSpaceLinks(project.path)
  if (!read.ok) return { text: read.why, failed: true }
  const ask = { from: from.ids, to: to.ids, kind: kind as SpaceLinkKind }
  const key = linkKey(ask)
  const session = door.here?.conversation ?? door.session ?? 'unknown'
  const nameOf = await namesOf(door)
  const said = (ids: readonly string[]) => {
    const found = findSpace(tree, { ids })
    return found.ok ? spaceSaid(found.path) : ids.join('/')
  }
  const marks = project.uid ? new LinkMarks(door.db) : null

  if (args.remove === true) {
    const link = read.file.links.find((one) => linkKey(one) === key)
    if (!link) return { text: 'There is no such link; nothing changed.', failed: false }
    if (!link.by) return { text: 'That link is the person’s; only they remove it.', failed: true }
    const slow = paced(door, project, session)
    if (slow) return { text: slow, failed: true }
    const done = editSpaceLinks(project.path, { remove: key })
    if (done.outcome === 'declined') return { text: done.why, failed: true }
    counted(door, project, session)
    if (project.uid) marks?.forget(project.uid, key)
    door.mapChanged?.(project.id)
    return { text: `Took back: ${said(ask.from)} ${kind === 'blocks' ? 'blocks' : 'shares with'} ${said(ask.to)}.`, failed: false }
  }

  const stacked = typeof args.stacked === 'boolean' ? args.stacked : undefined
  if (stacked !== undefined && kind !== 'blocks') return { text: 'stacked is for a blocks link only: a shares link makes nothing wait. Nothing was linked.', failed: true }
  /* The stacked mark of a blocks link that is there already: set alone. */
  if (stacked !== undefined && read.file.links.some((one) => linkKey(one) === key)) {
    const slow = paced(door, project, session)
    if (slow) return { text: slow, failed: true }
    const done = editSpaceLinks(project.path, { stack: key, on: stacked })
    if (done.outcome === 'declined') return { text: done.why, failed: true }
    if (done.outcome === 'unchanged') return { text: `That link is ${stacked ? 'stacked' : 'not stacked'} already; nothing changed.`, failed: false }
    counted(door, project, session)
    door.mapChanged?.(project.id)
    return { text: stackedSaid(said(ask.to), said(ask.from), stacked), failed: false }
  }
  const refused = linkRefusal(read.file.links, plansOf(door.db, project, tree, nameOf), tree, ask)
  if (refused) return { text: refused, failed: refused !== 'Already linked so; nothing changed.' }
  const slow = paced(door, project, session)
  if (slow) return { text: slow, failed: true }
  const module = door.here?.module ?? null
  const by: SpaceLinkBy = module ? { module, name: nameOf(module) } : AGENT_WITHOUT_MODULE
  const done = editSpaceLinks(project.path, { add: { ...ask, at: new Date(door.now?.() ?? Date.now()).toISOString(), by }, ...(stacked !== undefined ? { stacked } : {}) })
  if (done.outcome === 'declined') return { text: done.why, failed: true }
  counted(door, project, session)
  if (project.uid && done.link) marks?.mark(project.uid, linkKey(done.link), by.module, session === 'unknown' ? null : session, why || null)
  door.mapChanged?.(project.id)
  const line = kind === 'blocks' ? `${said(ask.to)} now waits for ${said(ask.from)}.${stacked ? ` ${stackedSaid(said(ask.to), said(ask.from), true)}` : ''}` : `${said(ask.from)} and ${said(ask.to)} now share. ${SHARES_MEANS}`
  return { text: `Linked: ${line} It is marked on the person’s Map as an agent’s, with Take back.`, failed: false }
}

/** What a stacked mark means, said where it is set and read (host slice H2). */
export function stackedSaid(to: string, from: string, on: boolean): string {
  return on
    ? `Stacked: once ${from}’s run finished its turn and its change is open, ${to} may start on ${from}’s unmerged branch. Kehikot never rebases it; if ${from}’s change is closed unmerged, ${to}’s run is told once.`
    : `Not stacked: ${to} waits for ${from}’s change to be merged.`
}

/** The map's nodes and edges in lines an agent reads. */
export function mapText(map: MapRead, only: string | null, projectName: string): string {
  const all = eachNode(map.nodes)
  const byKey = new Map(all.map((node) => [node.key, node]))
  const keep = (node: MapNode) => (only === 'needs-me' ? node.state === 'you' : only === 'blocked' ? node.state === 'blocked' : only === 'not-done' ? node.state !== 'done' : true)
  const lines: string[] = [
    `The Spaces Map of ${projectName}${map.unfolded.length ? ` (worked out in full: ${map.unfolded.join(', ')})` : ''}:`,
    `Root, the project’s own space, is the root space: the parent of the top-level spaces. Each space’s parent is the space it is under; a conversation reports to its parent space’s conversation, or works with the person directly when that has none live. Each space has one kehikko, named beside it.`,
  ]
  if (!map.links.ok) lines.push(map.links.why)
  const walk = (nodes: readonly MapNode[], depth: number) => {
    for (const node of nodes) {
      if (keep(node)) lines.push(`${'  '.repeat(depth)}- ${node.name} (${node.ghost ? `a step of a plan, ${node.step?.id}` : node.key}${node.kehikko ? `, kehikko ${JSON.stringify(node.kehikko)}` : ''}): ${SPACE_STATE_WORDS[node.state]} — ${node.why}${node.parent === 'off' ? ' Its sub-spaces work with the person directly: the person switched off its running of them.' : node.parent === 'stopped' ? ' The person stopped its running of its sub-spaces.' : ''}`)
      walk(node.children, depth + 1)
    }
  }
  walk(map.nodes, 0)
  const named = (key: string) => byKey.get(key)?.name ?? key
  const edgeLine = (edge: MapEdge) => {
    const whose = edge.source === 'plan' ? `from the plan (${edge.plan})` : edge.by ? `an agent’s (${edge.by.name})${edge.mark?.why ? `: ${edge.mark.why}` : ''}` : 'the person’s'
    const stack = edge.stacked ? ' — stacked: may start on its unmerged branch' : ''
    return edge.kind === 'blocks' ? `- ${named(edge.to)} waits for ${named(edge.from)} — ${whose}${stack}` : `- ${named(edge.from)} shares with ${named(edge.to)} — ${whose}`
  }
  if (map.edges.length) lines.push('Edges:', ...map.edges.map(edgeLine))
  else lines.push('No edges: no links, and no plan orders the steps of an unfolded space.')
  lines.push(`Sibling sub-spaces share without a link. ${SHARES_MEANS}`)
  return lines.join('\n')
}

async function readMapAt(door: Door, canvas: Canvas, args: Record<string, unknown>, placedSpace: readonly string[] | null): Promise<Answer> {
  const got = projectOf(door, canvas)
  if ('answer' in got) return got.answer
  const { project } = got
  if (!mapAndFlowsOn(project.path)) return { text: MAP_AND_FLOWS_OFF, failed: true }
  const tree = spaceTree(project.path)
  const asked = Array.isArray(args.spaces) ? args.spaces.flatMap((one) => (Array.isArray(one) && typeof one[0] === 'string' ? [one[0]] : typeof one === 'string' ? [one.split('/')[0]!] : [])) : []
  const unfold = args.unfold === true ? tree.map((one) => one.id) : asked.length ? asked : placedSpace?.length ? [placedSpace[0]!] : []
  const only = typeof args.only === 'string' ? args.only : null
  const nameOf = await namesOf(door)
  const map = await readMap({ db: door.db, project, entries: door.inbox?.open(project.id) ?? [], turns: door.stepTurns ? (root, epic) => door.stepTurns!.status(root, [epic]) : undefined, nameOf, ...(door.orchestration?.marks ? { parents: () => door.orchestration!.marks!(project) } : {}) }, unfold)
  return { text: mapText(map, only, project.name), failed: false }
}

/**
 * The lines `read_canvas` and `my_place` say of a space's links: what it waits for and blocks, whom it shares with
 * (by a link, and its siblings by rule), and what shares means. Nothing when Map and flows are off but that they are.
 */
export function linkWords(project: Pick<Project, 'path'>, space: readonly string[] | null | undefined): string {
  if (!mapAndFlowsOn(project.path)) return `${MAP_AND_FLOWS_OFF} The map tools change nothing here.`
  const read = readSpaceLinks(project.path)
  if (!read.ok) return read.why
  const links = read.file.links
  if (!space?.length) return links.length ? `This project has ${links.length} link${links.length === 1 ? '' : 's'} between spaces; read_map shows them.` : ''
  const tree = spaceTree(project.path)
  const name = (ids: readonly string[]) => {
    const found = findSpace(tree, { ids })
    return found.ok ? `${spaceSaid(found.path)} (${ids.join('/')})` : ids.join('/')
  }
  const here = nodeKey(space)
  const whose = (by: SpaceLinkBy | undefined) => (by ? `an agent’s, ${by.name}` : 'the person’s')
  const waits = links.filter((one) => one.kind === 'blocks' && nodeKey(one.to) === here).map((one) => `${name(one.from)} (${whose(one.by)})`)
  const blocks = links.filter((one) => one.kind === 'blocks' && nodeKey(one.from) === here).map((one) => `${name(one.to)} (${whose(one.by)})`)
  const shared = sharesOf(tree, links, space)
  const byLink = shared.filter((one) => one.how === 'link').map((one) => name(one.space))
  const siblings = shared.filter((one) => one.how === 'sibling').map((one) => name(one.space))
  const parts = [
    waits.length ? `it waits for ${waits.join(', ')}` : '',
    blocks.length ? `it blocks ${blocks.join(', ')}` : '',
    byLink.length ? `it shares with ${byLink.join(', ')} by a link` : '',
    siblings.length ? `it shares with its sibling sub-spaces ${siblings.join(', ')}` : '',
  ].filter(Boolean)
  if (!parts.length) return ''
  return `Links of this space: ${parts.join('; ')}. ${SHARES_MEANS} read_map shows the whole map; link_spaces links two spaces.`
}
