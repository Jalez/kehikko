import { LIMITS, ORCHESTRATION, WATCH_WHEN_NAMES } from 'kehikot-module-protocol'

import type { Answer, Door } from '../door.ts'
import { doorTool } from '../tool.ts'
import { REF_WATCH, REF_WATCH_WHEN, RefWatches } from '../../answers/refWatches.ts'

/**
 * A parent space's tools on the host's door (protocol 2.128.0, `PARENT_TOOL_NAMES`, and `close_run`, #737), for every agent module
 * alike. Listed to every conversation; only a conversation the person or a parent placed in a space with sub-spaces (or
 * a top-level space, or the project itself) is answered — the same one the space's parent wakes go to (`#claim`), over its own sub-spaces only, and anyone else is told why in words. What
 * each does is `Orchestration`'s (`server/agents/orchestrator/orchestration.ts`). No tool here, or anywhere on the door,
 * changes the person's limits or switches: those are theirs, on the page.
 */

const SPACE_ARG = {
  type: ['array', 'string'],
  items: { type: 'string' },
  description: 'A space at any depth: its path of ids from the top (["auth", "login"] or "auth/login"), or one id when it names one space. read_canvas prints them.',
}

const STEP_ARG = {
  type: 'object',
  properties: { module: { type: 'string' }, epic: { type: 'string' }, id: { type: 'string' } },
  required: ['module', 'epic', 'id'],
  description: 'A step of a plan, as its plan’s module lists it: the module that keeps the plan, the top-level space it is for (epic, that space’s older name), and the step’s id.',
}

const unset = (tool: string): Answer => ({ text: `${tool} is not available on this host.`, failed: true })
const of = (door: Door) => door.orchestration

/** Said in start_in_space's description: the space delegates (the person's decision; the protocol's `delegateLine`). */
export const DELEGATE_START =
  'Delegate fitting work here or message the sub-space’s live session. Never use your own subagents for it. Keep progress local unless requested. Send one short handoff on completion or a persistent blocker. Ask real questions promptly.'

export const startInSpaceTool = doorTool({
  name: 'start_in_space',
  schema: {
    description:
      'For the conversation of a space with sub-spaces (or of the project itself, the root space): start work in YOUR space’s '
      + 'subtree, at any depth — a new conversation with the kehikko’s agent, filed in that space (for a step of a plan, in a space '
      + 'of its own made for it). It starts in the project folder and gets that space’s worktree only by asking my_worktree: say in '
      + 'the brief whether it will change code. The person’s limits for spaces that run their sub-spaces hold; when one '
      + `is full the start waits in your queue (at most ${ORCHESTRATION.QUEUED}) and starts when a limit frees. Refused outside your `
      + 'subtree, the same start twice within ten minutes, the same brief again in a space while your last run of it is blocked on a '
      + 'permission prompt or stalled, and when the person said Never, switched your space’s running off or '
      + 'stopped it. my_place says whether you are a parent. '
      + DELEGATE_START,
    annotations: { title: 'Start work in a space', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        space: SPACE_ARG,
        step: STEP_ARG,
        title: { type: 'string', description: `One line, at most ${LIMITS.TITLE} characters.` },
        brief: { type: 'string', description: 'Task, outcome and any explicit progress request.' },
        findings: {
          type: 'array', minItems: 1, maxItems: 5,
          description: 'For a space without step, explicitly quote readable reports. Supply the reviewed revision and optionally an exact excerpt per report. References in the brief stay plain text.',
          items: { type: 'object', additionalProperties: false, required: ['report', 'revision'], properties: {
            report: { type: 'integer', minimum: 1 }, revision: { type: 'string' }, excerpt: { type: 'string' },
          } },
        },
        preview: { type: 'boolean', description: 'With findings, use true first to see the first turn without starting.' },
        previewToken: { type: 'string', description: 'To dispatch, replace preview with this value from the preview of the same request.' },
      },
      required: ['space', 'title', 'brief'],
    },
  },
  run: async ({ door }, args) => {
    const orchestration = of(door)
    return orchestration ? orchestration.startInSpace(door.here, orchestration.who(door.here), args) : unset('start_in_space')
  },
})

export const watchTool = doorTool({
  name: 'watch',
  schema: {
    description:
      'Wait for something without polling: it wakes you once, mid-turn, at your prompt or put away. '
      + `Any conversation: about { ref } (a merge request or pull request, as read_tracker spells it) with when ${REF_WATCH_WHEN} — when its CI `
      + `pipeline or checks finish (passed, failed, canceled), or it is merged or closed first; it lasts ${REF_WATCH.LASTS_MS / 3_600_000} hours; at most ${REF_WATCH.MOST} `
      + 'open. Use it after a push and end your turn, never gh pr checks --watch: it spends the person’s GraphQL limit (gh api …/check-runs not). '
      + 'For sub-spaces, avoid duplicating a handoff or open watch. Pick ONE sub-space or plan step and ONE condition '
      + `(${WATCH_WHEN_NAMES.join(', ')}). It fires once, then ends; it lasts 24 hours unless until says otherwise (7 days at most); `
      + `at most ${ORCHESTRATION.WATCHES} are open. why: one line the person reads in their Inbox, where they may take it back. `
      + 'remove: the id of one of your open watches, alone.',
    annotations: { title: 'Watch a change’s CI, a space or a step', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        about: {
          type: 'object',
          description: '{ ref: "!12" }, { space: [ids…] } or { step: { module, epic, id } } (epic: the older name of the top-level space), only one.',
          properties: { ref: { type: 'string' }, space: { type: 'array', items: { type: 'string' } }, step: STEP_ARG },
        },
        when: { type: 'string', enum: [REF_WATCH_WHEN, ...WATCH_WHEN_NAMES] },
        until: { type: 'string', description: 'When it ends, as an ISO date and time with its offset.' },
        why: { type: 'string', description: `One line, at most ${ORCHESTRATION.WATCH_WHY} characters.` },
        remove: { type: 'string', description: 'The id of one of your open watches: removes it.' },
      },
      required: [],
    },
  },
  run: async ({ door }, args) => {
    /* A ref is any conversation's to watch, at Root or any depth (`server/answers/refWatches.ts`); a space or step is a parent's. */
    if (RefWatches.asks(args)) return door.refWatches ? door.refWatches.watch(door.here, args) : unset('watch')
    if (typeof args.remove === 'string') {
      const removed = door.refWatches?.remove(door.here, args.remove)
      if (removed) return removed
    }
    const orchestration = of(door)
    return orchestration ? orchestration.watch(door.here, orchestration.who(door.here), args) : unset('watch')
  },
})

export const readOrchestrationTool = doorTool({
  name: 'read_orchestration',
  schema: {
    description:
      'Check status on demand: your sub-spaces and runs, each with its '
      + 'session (send_message to that session reaches that run alone) and what holds it (blocked on a permission prompt, stalled), the budget (at '
      + 'work, starts left this hour, how deep what you start may start), your queue (cancel_start takes one out), your open watches, and your recent acts with '
      + 'which the person took back. Read-only.',
    annotations: { title: 'Read your sub-spaces’ business', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: {}, required: [] },
  },
  run: async ({ door }) => {
    const orchestration = of(door)
    return orchestration ? orchestration.readOrchestration(door.here, orchestration.who(door.here)) : unset('read_orchestration')
  },
})

export const closeRunTool = doorTool({
  name: 'close_run',
  schema: {
    description:
      'For the conversation of a space with sub-spaces: close a run you started once it has finished or never started, or once '
      + 'nothing says what it does (its state is unknown, or it stalled), so it no longer counts toward the person’s at-work limit. '
      + 'start: its number, as read_orchestration lists it (start N). Refused for a run a turn of which runs or that waits for the '
      + 'person, and for one another space started. It stops nothing and leaves its conversation as it is; the person sees the '
      + 'close in their Inbox and may undo it. To put away ONLY an obsolete child decision (e.g. reassigned work), pass start, '
      + 'retire and why together. Copy the exact retire revision from read_orchestration after checking the item in read_inbox. '
      + 'Only the original parent may do this. It never answers, affects permissions or closes the run.',
    annotations: { title: 'Close a finished run', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: { start: { type: 'integer', description: 'The run’s start number (start N in read_orchestration).' },
      retire: { type: 'string', description: 'Current decision revision from read_orchestration.' },
      why: { type: 'string', description: 'Why the request is obsolete, for the person (1–200 characters).' },
    }, required: ['start'] },
  },
  run: async ({ door }, args) => {
    const orchestration = of(door)
    return orchestration ? orchestration.closeRun(door.here, orchestration.who(door.here), args, door.clearing) : unset('close_run')
  },
})

export const cancelStartTool = doorTool({
  name: 'cancel_start',
  schema: {
    description:
      'For the conversation of a space with sub-spaces: take a start you queued out of your queue before it starts (for one the '
      + 'work no longer needs, or that is being done another way). queued: its number, as read_orchestration lists it (queued N). '
      + 'Only your own queued starts; a run that already started is not cancelled here. The person sees the cancel in their Inbox '
      + 'and may take it back, which puts the start back in your queue.',
    annotations: { title: 'Cancel a queued start', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: 'object', properties: { queued: { type: 'integer', description: 'The queued start’s number (queued N in read_orchestration).' } }, required: ['queued'] },
  },
  run: async ({ door }, args) => {
    const orchestration = of(door)
    return orchestration ? orchestration.cancelStart(door.here, orchestration.who(door.here), args) : unset('cancel_start')
  },
})

const followRunTool = doorTool({
  name: 'follow_run',
  schema: {
    description: 'Follow one start number from read_orchestration through its first handoff. Set objective:true on follow to respect the objective for that step. Read returns unacknowledged events including the latest progress. Decisions and completion wake you once. Read report IDs with read_messages. After handling, ack through event number. Cancel ends only this follow.',
    annotations: { title: 'Follow one child run', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        start: { type: 'integer', minimum: 1 },
        action: { type: 'string', enum: ['follow', 'read', 'ack', 'cancel'] },
        event: { type: 'integer', minimum: 1 },
        objective: { type: 'boolean' },
      },
      required: ['start', 'action'],
    },
  },
  run: async ({ door }, args) => {
    const host = of(door)
    return host?.followRun ? host.followRun(door.here, host.who(door.here), args) : unset('follow_run')
  },
})

export const orchestratorTools = [startInSpaceTool, watchTool, readOrchestrationTool, closeRunTool, cancelStartTool, followRunTool]
