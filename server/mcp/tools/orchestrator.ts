import { LIMITS, ORCHESTRATION, WATCH_WHEN_NAMES } from 'kehikot-module-protocol'

import type { Answer, Door } from '../door.ts'
import { doorTool } from '../tool.ts'

/**
 * The project orchestrator's four tools on the host's door (protocol 2.122.0, notes 14), for every agent module
 * alike. Listed to every conversation; only the bound orchestrator is answered, and anyone else is told to ask it
 * with send_message. What each does is `Orchestration`'s (`server/agents/orchestrator/orchestration.ts`). No tool
 * here, or anywhere on the door, changes its limits, its settings or the choice of it: those are the person's, on
 * the page.
 */

const SPACE_ARG = {
  type: ['array', 'string'],
  items: { type: 'string' },
  description: 'A space at any depth: its path of ids from the top (["auth", "login"] or "auth/login"), or one id when it names one space. read_map prints them.',
}

const STEP_ARG = {
  type: 'object',
  properties: { module: { type: 'string' }, epic: { type: 'string' }, id: { type: 'string' } },
  required: ['module', 'epic', 'id'],
  description: 'A step of a plan, as read_map lists it: the module that keeps the plan, the top-level space it is for (epic, that space’s older name), and the step’s id.',
}

const unset = (tool: string): Answer => ({ text: `${tool} is not available on this host.`, failed: true })
const of = (door: Door) => door.orchestration

export const startInSpaceTool = doorTool({
  name: 'start_in_space',
  schema: {
    description:
      'The project orchestrator only: start work in a space of this project — a new conversation with the kehikko’s agent, '
      + 'filed in that space (for a step of a plan, in a space of its own with its own worktree). Your own limits hold, and '
      + 'everything your tree starts counts against them; when one is full the start waits in your queue (at most '
      + `${ORCHESTRATION.QUEUED}) and starts when a limit frees. Refused in a space whose own orchestrating is on, the same start `
      + 'twice within ten minutes, and when the person said Never or stopped you. Anyone else: ask the orchestrator with send_message.',
    annotations: { title: 'Start work in a space', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        space: SPACE_ARG,
        step: STEP_ARG,
        title: { type: 'string', description: `One line, at most ${LIMITS.TITLE} characters.` },
        brief: { type: 'string', description: 'What the run is to do.' },
      },
      required: ['space', 'title', 'brief'],
    },
  },
  run: async ({ door }, args) => {
    const orchestration = of(door)
    return orchestration ? orchestration.startInSpace(door.here, orchestration.who(door.here), args) : unset('start_in_space')
  },
})

export const setSpaceOrchestrationTool = doorTool({
  name: 'set_space_orchestration',
  schema: {
    description:
      'The project orchestrator only: turn a space’s own orchestrating on or off (kept as a flag on this computer). Each change is '
      + 'in your log, and the person may take it back. Anyone else proposes it to the person.',
    annotations: { title: 'Turn a space’s orchestrating on or off', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: { space: SPACE_ARG, on: { type: 'boolean' } },
      required: ['space', 'on'],
    },
  },
  run: ({ door }, args) => {
    const orchestration = of(door)
    return orchestration ? orchestration.setSpaceOrchestration(door.here, orchestration.who(door.here), args) : unset('set_space_orchestration')
  },
})

export const watchTool = doorTool({
  name: 'watch',
  schema: {
    description:
      'The project orchestrator only: subscribe to ONE space or step of this project and ONE condition '
      + `(${WATCH_WHEN_NAMES.join(', ')}). It fires once, then ends; it lasts 24 hours unless until says otherwise (7 days at most); `
      + `at most ${ORCHESTRATION.WATCHES} are open. why: one line the person reads in your log, where they may remove it. `
      + 'remove: the id of one of your open watches, alone.',
    annotations: { title: 'Watch a space or a step', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        about: {
          type: 'object',
          description: '{ space: [ids…] } or { step: { module, epic, id } } (epic: the older name of the top-level space), never both.',
          properties: { space: { type: 'array', items: { type: 'string' } }, step: STEP_ARG },
        },
        when: { type: 'string', enum: [...WATCH_WHEN_NAMES] },
        until: { type: 'string', description: 'When it ends, as an ISO date and time with its offset.' },
        why: { type: 'string', description: `One line, at most ${ORCHESTRATION.WATCH_WHY} characters.` },
        remove: { type: 'string', description: 'The id of one of your open watches: removes it.' },
      },
      required: [],
    },
  },
  run: ({ door }, args) => {
    const orchestration = of(door)
    return orchestration ? orchestration.watch(door.here, orchestration.who(door.here), args) : unset('watch')
  },
})

export const readOrchestrationTool = doorTool({
  name: 'read_orchestration',
  schema: {
    description:
      'The project orchestrator only: your open business — the runs of your tree, your budget (at work, starts left this hour, '
      + 'how deep your tree may start), your queue, your open watches, the spaces whose own orchestrating is on, and your recent '
      + 'acts with which the person took back. Read-only.',
    annotations: { title: 'Read your orchestration', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  run: async ({ door }) => {
    const orchestration = of(door)
    return orchestration ? orchestration.readOrchestration(door.here, orchestration.who(door.here)) : unset('read_orchestration')
  },
})

/**
 * `propose_orchestration` (host E, map design §5): ANY conversation proposes that a top-level space start its plan's
 * ready steps by itself. One item of Kehikot's own in the person's Inbox, Turn on / Dismiss; only their press turns it
 * on, and the proposing conversation is told what they chose.
 */
export const proposeOrchestrationTool = doorTool({
  name: 'propose_orchestration',
  schema: {
    description:
      'Propose to the person that a top-level space of this project start its own steps: each step of its plan that is ready '
      + 'would be started by Kehikot itself, with the kehikko’s agent, within the person’s limits. It ONLY proposes: one item in '
      + 'their Inbox, Turn on or Dismiss, and you are told what they chose. Refused when the space already does, has no steps, '
      + 'when starts by conversations are Never, and when you asked within a day and they have not answered.',
    annotations: { title: 'Propose a space’s own orchestrating', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        space: SPACE_ARG,
        why: { type: 'string', description: 'One or two sentences the person reads, at most 200 characters.' },
      },
      required: ['space', 'why'],
    },
  },
  run: ({ door }, args) => {
    const orchestration = of(door)
    return orchestration?.proposeOrchestration ? orchestration.proposeOrchestration(door.here, args) : unset('propose_orchestration')
  },
})

export const orchestratorTools = [startInSpaceTool, setSpaceOrchestrationTool, watchTool, readOrchestrationTool, proposeOrchestrationTool]
