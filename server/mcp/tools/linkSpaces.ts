import { LIMITS, SHARES_MEANS, doorSpace, findSpace, spaceSaid, type SpaceNode } from 'kehikot-module-protocol'

import { LINKS_PER_SESSION_HOUR, type SpacesLinkParams } from '../../answers/spaceMap.ts'
import type { Canvas } from '../../projects/canvases.ts'
import { projectById } from '../../projects/projects.ts'
import { spaceTreeView } from '../../projects/spaces.ts'
import { doorWho } from '../chainWords.ts'
import type { Answer, Door } from '../door.ts'
import { KEHIKKO_PROPERTY } from '../params.ts'
import { kehikkoTool } from '../tool.ts'
import { missingSaid, roster } from '../words.ts'

/**
 * `link_spaces`: an agent links two spaces of a project, or takes back a link it made. The links between spaces are the
 * host's data (`.kehikot/host/space-links.json`, one writer); a map only draws them. This is the same edit a module's
 * server asks for its conversation with the protocol's `spaces.link` (`SpaceMap.byAgent`): held to `linkRefusal`, signed
 * as the agent's (the person keeps it or takes it back), paced per conversation and per project, held while the parent
 * that started this work is stopped, and logged for a parent with Take back. Any two spaces at any depth, siblings or
 * not, Root's top-level spaces included: one rule at every depth.
 */

const SPACE_ARG = {
  type: ['array', 'string'],
  items: { type: 'string' },
  description: 'A space at any depth: its path of ids from the top (["auth", "login"] or "auth/login"), or one id when it names one space. read_canvas and my_place print them.',
}

export const linkSpaces = kehikkoTool({
  name: 'link_spaces',
  schema: {
    description:
      'Link two spaces of a project, or take back a link you made: kind blocks (to waits until from is done) or shares (no '
      + `direction). ${SHARES_MEANS} Any two spaces at any depth may be linked, including ones under different parents; `
      + 'sibling sub-spaces share already, without a link, and edit_space’s follows / precedes put a space in its own '
      + 'parent’s chain. The order of the steps of one plan is that plan’s: change it with the module that keeps the plan. '
      + 'Refused, in words: a loop (named), a space and one it holds or is held by, a space that is not there, a link the '
      + `person made (only they remove it), and more than ${LINKS_PER_SESSION_HOUR} changes by one conversation in an hour. `
      + 'Every link you make is marked as an agent’s: the person keeps it or takes it back. why: one line the person reads '
      + 'on the link, saying what the later space needs from the earlier one.',
    annotations: { title: 'Link two spaces', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        ...KEHIKKO_PROPERTY,
        from: SPACE_ARG,
        to: SPACE_ARG,
        kind: { type: 'string', enum: ['blocks', 'shares'] },
        remove: { type: 'boolean', description: 'true: take back this link (one an agent made only).' },
        stacked: {
          type: 'boolean',
          description:
            'blocks only. true: once from’s run finished its turn and its change is open, to may start with its worktree based '
            + 'on from’s unmerged branch instead of waiting for the merge (never rebased by Kehikot). false: wait for the merge '
            + '(the default). Given for a blocks link that is there already, it sets only this.',
        },
        why: { type: 'string', description: `Why, in one line of at most ${LIMITS.SPACE_LINK_WHY} characters.` },
      },
      required: ['from', 'to', 'kind'],
    },
  },
  run: ({ door, canvas }, args) => linkSpacesAt(door, canvas, args),
})

/** What `link_spaces` says, apart from the refusals the links' writer words itself. */
export const LINK_SPACES_SAYS = {
  kind: 'kind is blocks or shares. Nothing was linked.',
  why: `why is one line of at most ${LIMITS.SPACE_LINK_WHY} characters. Nothing was linked.`,
  stacked: 'stacked is for a blocks link only: a shares link makes nothing wait. Nothing was linked.',
  space: 'A space is named by its path of ids (["auth", "login"] or "auth/login"), or by one id.',
  noDoor: 'This host was not given the links between spaces, so nothing was linked.',
  marked: 'It is marked as an agent’s link: the person keeps it or takes it back.',
} as const

/** A space argument, resolved against the tree: its path of ids, or why not in words. */
function spaceArg(tree: readonly SpaceNode[], raw: unknown): { ok: true; ids: string[] } | { ok: false; why: string } {
  const asked = doorSpace({ space: raw })
  if (!asked) return { ok: false, why: LINK_SPACES_SAYS.space }
  const found = findSpace(tree, asked)
  return found.ok ? { ok: true, ids: found.path.map((step) => step.id) } : { ok: false, why: found.why }
}

/** What a stacked mark means, said where it is set. */
export function stackedSaid(to: string, from: string, on: boolean): string {
  return on
    ? `Stacked: once ${from}’s run finished its turn and its change is open, ${to} may start on ${from}’s unmerged branch. Kehikot never rebases it.`
    : `Not stacked: ${to} waits for ${from}’s change to be merged.`
}

/** The edit the arguments ask for, or why they ask for none. */
function askOf(args: Record<string, unknown>, tree: readonly SpaceNode[]): { ok: true; params: SpacesLinkParams } | { ok: false; why: string } {
  const kind = args.kind
  if (kind !== 'blocks' && kind !== 'shares') return { ok: false, why: LINK_SPACES_SAYS.kind }
  const why = typeof args.why === 'string' ? args.why.replace(/\s+/g, ' ').trim() : ''
  if (why.length > LIMITS.SPACE_LINK_WHY) return { ok: false, why: LINK_SPACES_SAYS.why }
  const stacked = typeof args.stacked === 'boolean' ? args.stacked : undefined
  if (stacked !== undefined && kind !== 'blocks') return { ok: false, why: LINK_SPACES_SAYS.stacked }
  const from = spaceArg(tree, args.from)
  if (!from.ok) return { ok: false, why: `${from.why} Nothing was linked.` }
  const to = spaceArg(tree, args.to)
  if (!to.ok) return { ok: false, why: `${to.why} Nothing was linked.` }
  const remove = args.remove === true
  return {
    ok: true,
    params: { act: remove ? 'remove' : 'add', from: from.ids, to: to.ids, kind, ...(!remove && stacked !== undefined ? { stacked } : {}), ...(!remove && why ? { why } : {}) },
  }
}

export function linkSpacesAt(door: Door, canvas: Canvas, args: Record<string, unknown>): Answer {
  const project = canvas.project === null ? null : projectById(door.db, canvas.project)
  if (!project) return { text: `kehikko ${canvas.id} (${canvas.name}) is in no project, so it has no spaces. Pass project (a project’s folder, name or id).\n\n${roster(door.db)}`, failed: true }
  if (project.missing) return { text: missingSaid(project), failed: true }
  const byAgent = door.spaceLinks?.byAgent
  if (!byAgent) return { text: LINK_SPACES_SAYS.noDoor, failed: true }
  const tree = spaceTreeView(project.path)
  const asked = askOf(args, tree)
  if (!asked.ok) return { text: asked.why, failed: true }
  const { params } = asked
  const here = door.here && door.here.project.id === project.id ? door.here : null
  const done = byAgent(project, params, doorWho(door, `door:${canvas.id}`), here)
  if (done.outcome === 'declined') return { text: done.why, failed: true }
  const said = (ids: readonly string[]) => {
    const found = findSpace(tree, { ids })
    return `${found.ok ? spaceSaid(found.path) : ids.join(' › ')} (${ids.join('/')})`
  }
  const [from, to] = [said(params.from), said(params.to)]
  if (done.outcome === 'unchanged') return { text: done.why || 'Already so; nothing changed.', failed: false }
  if (params.act === 'remove') return { text: `Took back in ${project.name}: ${from} ${params.kind === 'blocks' ? 'blocks' : 'shares with'} ${to}.`, failed: false }
  const line = params.kind === 'blocks' ? `${to} now waits for ${from}.${params.stacked !== undefined ? ` ${stackedSaid(to, from, params.stacked)}` : ''}` : `${from} and ${to} now share. ${SHARES_MEANS}`
  return { text: `Linked in ${project.name}: ${line} ${LINK_SPACES_SAYS.marked}`, failed: false }
}
