import {
  LIMITS,
  callDeclined,
  callUnavailable,
  methodParams,
  type ActivityItem,
  type AddressIntent,
  type AddressOpenResult,
  type CodeLocation,
  type LocationIntent,
  type LocationSetResult,
  type FilterChoice,
  type FoldResult,
  type ExpandResult,
  type SettingsOpenResult,
  type Passage,
  type ProjectPickResult,
  type ServicesCallResult,
  type Showing,
  type ShowAsk,
} from 'kehikot-module-protocol'
import { instanceSlot, instanceSpaceForWrite } from '@/shared/instances.ts'
import type { Emitted } from './events.ts'

/**
 * What came of asking for a container's filters to move.
 *
 * A refusal carries a sentence and not a code, for the reason every refusal in
 * this file does: the reader is a program's author, and "the container showing
 * this module is pinned" is something they can act on where a number is not.
 *
 * `filters` on success is what the canvas SETTLED on, which is not always what
 * was asked for — see the handler.
 */
export type Filtered = { ok: true; filters: FilterChoice } | { ok: false; error: string }

/**
 * What came of asking the person which project — as the canvas answers it.
 *
 * The protocol's own result, whole, rather than a shape of this host's own.
 * There is nothing here for a host to have an opinion about: the three
 * outcomes are the protocol's, `declined` is what a host with no projects
 * answers, and inventing a fourth word on this side would mean translating it
 * back into one of three at the door — which is where a "no projects" that the
 * protocol refuses to say would leak out.
 */
export type Picked = ProjectPickResult

/**
 * What came of asking for containers to be folded or unfolded: the protocol's
 * own result, whole, for the reason `Picked` is one. `folded` and `unfolded`
 * are what the call changed and nothing it left alone.
 */
export type Folded = FoldResult
import { shaped } from '../shared/shape.ts'
import { ANSWERED_BY_THE_VIEW } from '../shared/division.ts'
import type { Answer, Ask } from './conversation.ts'
import { CALL_NOT_MADE } from './reachable.ts'
import { SPACE_EDIT_METHODS, relaySpaceEdit } from './spaceEdits.ts'
import { SERVICE_CALL_PAGE_SAYS } from './serviceCalls.ts'
import { hold, undeclaredLine } from '../shared/grants.ts'

/**
 * How a framed module's question gets answered.
 *
 * Two destinations and one rule for choosing between them.
 *
 * **Almost everything goes to the server.** The page RELAYS it — it does not
 * decide it. That boundary matters: the page is a document with a module's own
 * frame inside it, and a check written here would be a check running in the
 * same tab as the thing it is checking. The server is a process no module can
 * reach except through one endpoint, over material — the registry — that no
 * module can write to.
 *
 * **`view.goto` is answered here**, because it is the one method that is not
 * about the host's material at all. It asks the host to SHOW something, and
 * what is shown is a property of the canvas. A server has no view; sending it
 * there would mean the server answering a question about a screen it cannot
 * see, then pushing the answer back to the screen over a channel that would
 * have to be invented for the purpose. **`view.fold`** is the same kind of
 * question — which containers are drawn at full height — and is answered here
 * with it.
 *
 * **`selection.set`, `passage.set` and `events.emit` are answered here for the
 * same reason, one step further on.** None is about a screen exactly; all are
 * about something only this half of the host possesses. A selection and a
 * passage both become part of the context every framed module is told, and the
 * context is composed by the canvas. An event has to arrive INSIDE a frame, and every frame is a window in
 * this page — the server has never held one and could not be given one. The
 * channel-invented-for-the-purpose argument above is the same argument, and it
 * bites harder here: that channel's entire cargo would be events the page then
 * re-posts.
 */

const viewMethods = new Set<string>(ANSWERED_BY_THE_VIEW)
const params = new Map<string, (typeof methodParams)[keyof typeof methodParams]>(
  Object.entries(methodParams),
)

/**
 * A `view.goto` the canvas checks before it moves. `project` and `show` (protocol 2.28.0): another
 * project to stand in first, and one thing to be shown where the move ends; see `shared/navigate.ts`.
 * A switch of project is answered once the project's epics are read there, hence the promise.
 */
export interface GotoCall {
  epic: string
  parts?: string[]
  kehikko?: string
  project?: string
  show?: ShowAsk
}
/**
 * The move within the open project the page makes for itself (the Inbox's Go to it, a switch's arrival): a
 * `GotoCall`, or a space by its whole path — `[]` and no epic being Root, the whole project.
 */
export type HereCall = Omit<GotoCall, 'epic'> & { epic: string | null; space?: string[]; spacePicked?: string[] }

export interface GotoAnswer {
  outcome: 'moved' | 'declined' | 'no-such-target'
  epic: string | null
  why: string
}

/** Where a frame stands, as its page was last told: a pinned one stays where it was pinned. */
export interface FrameStands {
  pinned: boolean
  /** The project's id that travels (`context.projectId`); null when it was told none. */
  projectId: string | null
  epic: string | null
  parts: string[]
  /** The space by its path of ids, when it was told one. */
  space?: string[]
}

/** What the canvas can do when a module asks it to move. */
export interface CanvasControls {
  /** Make this the canvas's subject, and tell every module. */
  showEpic(epic: string): void
  /**
   * `view.goto` carrying `parts` and/or `kehikko` (protocol 1.4.0): switch to
   * that kehikko, make the epic the subject and pick exactly those parts. The
   * canvas answers the outcome, for it is the half that knows the epics, the
   * parts and the kehikot; an epic, a part or a kehikko it does not have is
   * `no-such-target` and nothing is changed. The person's arrangement is never
   * changed beyond switching to a kehikko and picking parts.
   */
  goto(call: GotoCall, from?: string): GotoAnswer | Promise<GotoAnswer>
  /**
   * `view.goto { epic, step }`: once the epic is the subject, walk every OTHER
   * container on the open kehikko to that step (`kehikot.goto`) — a person's
   * press on a step in a module that shows steps turning the whole kehikko. See `shared/jump.ts`.
   * Absent: the step is not walked, as before.
   */
  walkStep?(target: { epic: string; step: number }, from: string): void
  /**
   * Make this the canvas's selection, and tell every module.
   *
   * The canvas does not check these refs against anything, and could not: it
   * holds no trackers and has never heard of `gh#131`. What it can vouch for is
   * that these are the refs somebody picked, which is exactly what it goes on
   * to say. See the essay on `selection` in the protocol's `wire.ts`.
   *
   * `from` is supplied by `makeAsk` out of the registration, as it is for
   * `emit`, and it is new here. The canvas always knew which frame picked —
   * the call arrived from a window — and never wrote it down. Now it does, so
   * that the refs can also appear in that container's own row of
   * `context.containers`; see `host/showing.ts`. Nothing about what is
   * selected changed.
   */
  select(from: string, refs: string[]): void
  /**
   * Say where in a document somebody is pointing, and tell every module.
   *
   * The canvas checks nothing about it and could not: it has not opened the
   * file, cannot say the path exists, cannot say the offsets are inside it, and
   * cannot say the quote is what is there now — or ever was. What it can vouch
   * for is that a module on this canvas reported somebody pointing here, which
   * is exactly what it goes on to say. The protocol's `passage` essay is
   * unusually blunt that this field is a claim by the pointing module rather
   * than the host's own knowledge, and the honest thing for the host to do
   * about that is relay it unchanged rather than dress it up with checks it
   * would have to invent.
   *
   * `null` clears it, and is a real call rather than an absence: "no document
   * is open" is a state every consumer has to be able to move into.
   *
   * `from`, for the reason `select` has it: the container that pointed is the
   * container showing what it pointed at, and its row in `context.containers`
   * says so.
   */
  point(from: string, passage: Passage | null): void
  /**
   * Say where in a change's code somebody is pointing on the open kehikko, and
   * tell every module (protocol 2.13.0). See `shared/location.ts`.
   *
   * Unlike `point`, it CAN come back without being taken: a place in a change
   * nobody picked out is `not-selected`, and a kehikko-less canvas declines.
   * `from` is supplied out of the registration, as it is for `point`, and
   * becomes the location's `by` — never anything the frame wrote.
   */
  locate(from: string, location: CodeLocation | null, intent: LocationIntent | undefined): LocationSetResult
  /**
   * Hand a web address to the open kehikko (protocol 2.16.0). See
   * `shared/address.ts`: `shown` when a container there shows pages, `offered`
   * when none does and the person was asked instead, `declined` otherwise.
   * `from` is supplied out of the registration and becomes the address's `by`.
   */
  openAddress(from: string, url: string, title: string | undefined, intent: AddressIntent | undefined, slot?: string): AddressOpenResult
  /**
   * Hold what one container says it is showing, and tell every module.
   *
   * The canvas checks nothing about it and could not — a module saying "I am
   * showing chapter three" is a claim about the inside of a frame on another
   * origin. What it can vouch for is that THIS frame said so, and it relays
   * exactly that: the statement, in that container's row, attributed by the
   * host's own material and never by anything the frame wrote. See the essay
   * on `showingSchema` in the protocol's `wire.ts`.
   *
   * Whole replacement, and `{ refs: [], documents: [] }` is a real call: a
   * container that closed its document says so this way, for the reason a
   * `null` passage exists.
   */
  show(from: string, showing: Showing): void
  /**
   * Carry one module's event to whoever consumes the format.
   *
   * The sender is a parameter and is supplied by `makeAsk` out of the
   * registration this conversation was built on — it is deliberately NOT
   * reachable from anything the frame said. See the essay in `events.ts`: a
   * module that could name its own sender could post under another module's
   * name onto a panel whose whole job is attribution.
   */
  emit(from: string, extension: string, payload: unknown): Emitted
  /**
   * Put one container's own filters somewhere, if the canvas will.
   *
   * `from` is supplied out of the registration this conversation was built on,
   * exactly as it is for `emit`, and for a stronger reason: a module that could
   * name its own target would be able to move ANOTHER container's filters, and
   * a filter is what somebody is looking through. It reaches the container
   * showing this module on the open kehikko, and nothing else.
   *
   * The canvas may decline — see `Filtered` — and a module has to keep working
   * when it does. This is a request in the same sense `passage.set` is.
   */
  filter(from: string, choice: FilterChoice): Filtered
  /**
   * Ask the person to choose a project, and answer when they have.
   *
   * ## A promise, because the answer is a person
   *
   * Every other control here returns at once. This one opens a dialog and
   * settles when somebody presses something, which may be a minute later — so
   * it is the only `CanvasControls` member that is asynchronous, and the wire
   * carries the wait without change: `request`/`response` correlates by id and
   * has always allowed a slow host. What it does NOT carry unchanged is the
   * module's clock, which is the caller's business and is why the protocol
   * grew a per-call deadline rather than this host doing anything clever.
   *
   * ## `from` is supplied out of the registration, as it is for `emit`
   *
   * The dialog says who is asking, and it says it in the host's own words. A
   * module that could name itself here — or write the sentence in the dialog —
   * would be writing in the host's voice on the one screen where a person is
   * deciding whether to hand over a folder. Nothing the frame said reaches it.
   *
   * The canvas may decline, and declining is also what it answers when it holds
   * no projects at all: see `Picked`.
   */
  pickProject(from: string): Promise<Picked>
  /**
   * Fold containers to their headers or unfold them, if the canvas will.
   *
   * `from` out of the registration, as for `emit`, and it does two jobs: the
   * asker has to be on the kehikko that is open — a module acts only where it
   * is — and its NAME is what the fold control says until the person presses
   * it ("folded by <module name>"). A module that could name itself would be signing
   * somebody else's name on a container that just shut.
   *
   * The canvas may decline: a drag is in hand, a dialog is open. See `asked`
   * in `host/folds.ts`.
   */
  fold(from: string, call: { fold: string[]; unfold: string[] }): Folded
  /**
   * Show the asker's own container large over the canvas for a while, or put it back (`view.expand`,
   * protocol 2.58.0). `from` out of the registration: a module expands only its own container.
   * `pressed` is whether the person's press in its page was fresh when the call came — expanding
   * needs one. See `host/expand.ts`. Absent: declined.
   */
  expand?(from: string, call: { expand: boolean }, pressed: boolean): ExpandResult
  /**
   * Open the asker's OWN settings, at the setting `key` names (`settings.open`, protocol 2.90.0).
   * `from` out of the registration: a module opens only its own. Only on the person's fresh press
   * (`pressed`). Absent: declined.
   */
  openSettings?(from: string, call: { key?: string }, pressed: boolean): SettingsOpenResult
  /**
   * Hold one module's whole list of activity (`activity.set`, protocol 1.5.0),
   * replacing its last one. `from` is out of the registration, as for `emit`:
   * a module can only say what its own things are doing. Declined with a
   * sentence when no project is open, since the list is held per project.
   */
  activity?(from: string, items: ActivityItem[]): { outcome: 'taken' | 'declined'; taken: number; why: string }
  /**
   * The person's Inbox, for a module's page that declares `inbox:person` (protocol 2.79.0): every
   * `inbox.*` call, with whether the person's press in the frame was fresh when it came. Answered by
   * the page from the record it holds (`host/inboxDoor.ts`). Absent: declined.
   */
  inbox?(from: string, method: string, params: unknown, pressed: boolean): Promise<Answer>
  /**
   * Another module's service, called from this module's page (`services.call`, protocol 2.116.0): on the
   * person's fresh press, and then in the host's own dialog, every time. `stands` is what the frame that
   * asked was last told of where it is. See `host/serviceCalls.ts`. Absent: declined.
   */
  callService?(from: string, params: unknown, pressed: boolean, stands: FrameStands | null): Promise<ServicesCallResult>
  /** What the frame that asked was last told of where it stands; a pinned one is told its own place. */
  stands?(): FrameStands | null
  /**
   * Which project the canvas is standing in, as an id, read at call time.
   *
   * A function rather than a value because it is read when the call is MADE,
   * not when the conversation was built. A module's page is loaded once and
   * shown on whichever kehikko asks for it, and a person switches project under
   * it without the frame being told anything — so a project captured at mount
   * would send every epic question to the project that happened to be open the
   * first time the module appeared, forever, and answer it correctly out of the
   * wrong folder.
   *
   * An id and never a path. This value ends up in the body of `/host/call`,
   * which is the one endpoint every framed module can reach; a path there would
   * be a way to name any folder on the disk. The server turns the id into a
   * folder out of its own table.
   */
  project(): number | null
  /**
   * What one module may be handed of an answer the server gave, on the open kehikko: the steps of a
   * provider whose steps the person switched off for it there are left out (`stepsWithheld`,
   * `shared/connections.ts`). Absent, every answer goes as the server gave it.
   */
  withhold?(module: string, method: string, data: unknown): unknown
  /**
   * Where the frame that asked stands (protocol 2.50.0): the epic, the parts and
   * the kehikko's key, for the by-line of the person's message (`messages.say`).
   * Absent or null: none said.
   */
  place?(): { epic: string | null; parts: string[]; kehikko: string | null } | null
  /**
   * Which kehikko the frame that asked stands on, as an id (protocol 2.51.0):
   * where a `state.set` that names none is kept. Absent or null: none said,
   * and the server keeps it for the module.
   */
  kehikko?(): number | null
  /**
   * A module kept a string for one of its containers (`state.set`, protocol
   * 2.51.0), told to the page before the server has it, so the next context for
   * that container carries it. The page holds it; it never reads it.
   */
  kept?(module: string, kehikko: number | null, state: string, slot?: string | null): void
  /**
   * The instance THIS frame was last told it is (protocol 2.133.0): `context.instance.key`, this module in
   * the space the page shows. Where a `state.set` that names none is kept. Absent or null: none said.
   */
  instance?(): string | null
}

/** What the person is told back when their message could not be proven theirs (protocol 2.50.0). */
export const SAY_SAYS = {
  noPress: 'A message as the person goes only on their press in this module, and none came with it. Nothing was sent.',
  noManifest: 'This host has not read this module’s manifest, so it sends nothing as the person for it.',
} as const

/**
 * The person's own message (protocol 2.50.0, `messages.say`), relayed by this
 * page — the half that can see the person's press. Only when the request came
 * while their press in the frame was fresh (`how.pressed`, read on arrival),
 * and only on `/host/messages/say`, which is `PAGE_ONLY`: the server then holds
 * the manifest and the person's grant, and stamps it. Every refusal is the
 * method's `declined`.
 */
async function sayAsPerson(moduleId: string, rawParams: unknown, how: { pressed: boolean } | undefined, canvas: CanvasControls): Promise<Answer> {
  if (!how?.pressed) return succeeded('messages.say', { outcome: 'declined', why: SAY_SAYS.noPress })
  const schema = params.get('messages.say')!
  const parsed = schema.safeParse(rawParams ?? {})
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return failed(`messages.say was called with something the canvas will not accept: ${issue?.path.length ? issue.path.join('.') : 'params'} — ${issue?.message ?? 'malformed'}.`)
  }
  try {
    const response = await fetch('/host/messages/say', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ module: moduleId, project: canvas.project(), place: canvas.place?.() ?? null, pressed: true, params: parsed.data }),
    })
    const body = (await response.json()) as Answer
    if (typeof body !== 'object' || body === null || typeof body.ok !== 'boolean') return failed("The host's server answered something that is not an answer.")
    return body
  } catch {
    return failed(CALL_NOT_MADE)
  }
}

/** `services.call` (protocol 2.116.0), handed to the canvas. Fails closed: with no manifest read (`read`), nothing is relayed. */
async function callService(moduleId: string, rawParams: unknown, how: { pressed: boolean } | undefined, canvas: CanvasControls, read: boolean): Promise<Answer> {
  if (!read) return notAskedFor('services.call', SERVICE_CALL_PAGE_SAYS.noManifest)
  if (!canvas.callService) return succeeded('services.call', callUnavailable('This canvas relays no calls.'))
  return succeeded('services.call', await canvas.callService(moduleId, rawParams, how?.pressed === true, canvas.stands?.() ?? null))
}

/** The person's edit of the spaces' map (protocol 2.132.0), on their fresh press. Fails closed: with no manifest read (`read`), nothing is relayed. */
function spaceEdit(moduleId: string, method: string, rawParams: unknown, how: { pressed: boolean } | undefined, canvas: CanvasControls, read: boolean): Promise<Answer> {
  if (!read) return Promise.resolve(notAskedFor(method, SAY_SAYS.noManifest))
  return relaySpaceEdit(moduleId, method, rawParams, how?.pressed === true, canvas.project())
}

const NOT_KEEPING = { keeping: null, standingInstance: null } as const

/**
 * A `state.set`, told to the page before the server has it (protocol 2.51.0): for the container, and since
 * 2.133.0 for the instance — the one it names when it is its own, else its frame's. Answers what the call
 * to the server carries.
 */
function keptHere(moduleId: string, rawParams: unknown, canvas: CanvasControls): { keeping: ReturnType<typeof keptAt>; standingInstance: string | null } {
  const keeping = keptAt(rawParams, canvas.kehikko?.() ?? null)
  if (!keeping) return NOT_KEEPING
  const standingInstance = canvas.instance?.() ?? null
  const instanceSpace = instanceSpaceForWrite(moduleId, keeping.instance, standingInstance)
  const project = canvas.project()
  const slot = instanceSpace !== null && project !== null ? instanceSlot(project, instanceSpace) : null
  if (slot !== null || keeping.kehikko !== null) canvas.kept?.(moduleId, keeping.kehikko, keeping.state, slot)
  return { keeping, standingInstance }
}

/**
 * Where a `state.set` is kept and what (protocol 2.51.0): the kehikko the
 * module named, else `standing` (the frame's), and the string; since 2.133.0
 * also the instance it named, if any. `null` for a
 * call that is not a well-formed `state.set`, which the server refuses itself.
 */
export function keptAt(params: unknown, standing: number | null): { kehikko: number | null; state: string; instance: string | null } | null {
  if (typeof params !== 'object' || params === null) return null
  const { state, kehikko, instance } = params as { state?: unknown; kehikko?: unknown; instance?: unknown }
  if (typeof state !== 'string' || state.length > LIMITS.MODULE_STATE) return null
  if (kehikko !== undefined && !(typeof kehikko === 'number' && Number.isInteger(kehikko))) return null
  return { kehikko: typeof kehikko === 'number' ? kehikko : standing, state, instance: typeof instance === 'string' ? instance : null }
}

/**
 * Build the `ask` for one module's conversation.
 *
 * Bound to a module id because every relayed call carries it and because the
 * server decides `unknown-module` from it. The id comes from the registration
 * — the host's own material — and never from anything the frame said.
 */
export function makeAsk(
  moduleId: string,
  canvas: CanvasControls,
  /**
   * Whether this module's manifest asks for a capability (`declares.uses`).
   * Every method the canvas answers is held to it — the server holds the ones
   * it answers; see `shared/grants.ts`. Absent, nothing is held: a test of what
   * the canvas does with a call, not a framed module.
   */
  may: ((capability: string) => boolean) | null = null,
): Ask {
  return async (method, rawParams, how) => {
    if (viewMethods.has(method)) {
      if (may) {
        const held = hold(method, may)
        if (held.held) return notAskedFor(method, held.why)
        if ('undeclared' in held) console.warn(`[host] ${undeclaredLine(moduleId, method, held.undeclared)}`)
      }
      if (method.startsWith('inbox.')) {
        /* Fails closed like `messages.say`: with no manifest read, the person's Inbox is not shown or acted on. */
        if (!may) return notAskedFor(method, SAY_SAYS.noManifest)
        if (!canvas.inbox) return failed('This canvas holds no Inbox to show.')
        return canvas.inbox(moduleId, method, rawParams, how?.pressed === true)
      }
      if (method === 'messages.say') {
        /* Fails closed: with no manifest read, nothing is sent as the person. */
        if (!may) return notAskedFor(method, SAY_SAYS.noManifest)
        return sayAsPerson(moduleId, rawParams, how, canvas)
      }
      if (method === 'services.call') return callService(moduleId, rawParams, how, canvas, may !== null)
      if (SPACE_EDIT_METHODS.has(method)) return spaceEdit(moduleId, method, rawParams, how, canvas, may !== null)
      /* Protocol 2.117.0: this host opens no page in a window of its own yet, and says so (`ALWAYS_REFUSED`). */
      if (method === 'page.window') return succeeded(method, { outcome: 'unavailable', why: 'This Kehikot does not open a page in a window of its own. Nothing was opened.' })
      return answerInTheView(moduleId, method, rawParams, canvas, how)
    }

    /* Protocol 2.51.0: a module's kept string is for one container — the
       kehikko it names, else the one its frame stands on. */
    const { keeping, standingInstance } = method === 'state.set' ? keptHere(moduleId, rawParams, canvas) : NOT_KEEPING

    try {
      const response = await fetch('/host/call', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          module: moduleId,
          method,
          params: rawParams ?? {},
          /* Where the canvas is standing, so the server reads this project's
             epics and not the one directory a variable named at startup. Read
             now rather than captured — see `project` on `CanvasControls`. */
          project: canvas.project(),
          ...(keeping ? { kehikko: keeping.kehikko } : {}),
          ...(standingInstance ? { instance: standingInstance } : {}),
        }),
      })
      const body = (await response.json()) as Answer
      if (typeof body !== 'object' || body === null || typeof (body as Answer).ok !== 'boolean') {
        return failed("The host's server answered something that is not an answer.")
      }
      if (body.ok && canvas.withhold) {
        const data = canvas.withhold(moduleId, method, body.data)
        return data === body.data ? body : { ok: true, data }
      }
      return body
    } catch {
      /* The host's own server is unreachable from the host's own page. Almost
         always the server restarting under a page left open — and since `run.sh`
         supervises the API, "it may be restarting" describes something that is
         actually happening rather than a hopeful guess. `failed` rather than
         `unknown-method`, because the protocol is explicit that the two mean
         different futures and this one is worth retrying.

         The words live in `host/reachable.ts` with the rest of this host's
         sentences about the same fault. This one stays short and separate
         there, because it is read by a PROGRAM and shown inside a container
         that is not this host's to lay out. */
      return failed(CALL_NOT_MADE)
    }
  }
}

/**
 * `view.goto`, answered by the canvas.
 *
 * An epic is honoured: the canvas has a subject, and "show that one" is exactly
 * what a subject is for, so the canvas moves and answers `moved`.
 *
 * A step or a reference is declined. There is no document open on a canvas and
 * so no page with anchors for a reference to land on — and `declined` is the
 * word for that rather than `no-such-target`, which would send a module looking
 * for a target that was never the problem. Neither branch is an error: the call
 * was well-formed and was understood, and the protocol gives the outcome a
 * shape precisely so that "I moved" and "I would rather not" do not both have
 * to arrive as failures.
 */
function answerInTheView(
  /**
   * Who is asking, from the registration this conversation was built on.
   *
   * Threaded down here for one reason and it is `events.emit`: the sender's
   * name has to come from the host's own material. The frame never sees this
   * string in a place it could change it.
   */
  moduleId: string,
  method: string,
  rawParams: unknown,
  canvas: CanvasControls,
  /** Whether the person's press in the frame was fresh when the call came (`view.expand`). */
  how?: { pressed: boolean },
): Answer | Promise<Answer> {
  const schema = params.get(method)
  if (!schema) return failed('The canvas claims to answer that method and has no shape for it.')

  const parsed = schema.safeParse(rawParams ?? {})
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const where = issue?.path.length ? issue.path.join('.') : 'params'
    return failed(`${method} was called with something the canvas will not accept: ${where} — ${issue?.message ?? 'malformed'}.`)
  }

  /*
   * A selection, which is not a movement and so is not a `view.goto`.
   *
   * It is answered here rather than by the server because it changes the
   * context, and the context is the canvas's to compose. What comes back is a
   * plain success: unlike a walk, there is no outcome to report — the canvas
   * has no grounds to decline, since it is not being asked to find anything,
   * only to hold what it was handed and repeat it.
   */
  if (method === 'selection.set') {
    const { refs } = parsed.data as { refs: string[] }
    canvas.select(moduleId, refs)
    return succeeded(method, { selection: refs })
  }

  /*
   * A passage, which is the same act on a different kind of thing.
   *
   * Answered here for the reason `selection.set` is — it changes the context,
   * and the context is the canvas's to compose — and it succeeds plainly for
   * the same reason: the canvas is not being asked to FIND anything, only to
   * hold what it was handed and repeat it, so it has no grounds to decline.
   *
   * `parsed.data` and never `rawParams`. The schema is the protocol's own, it
   * fills `page`, `from`, `to` and `quoted` with their defaults, and it is the
   * thing that refuses a half-range — a `from` with no `to` — which the essay
   * on `passageSchema` calls a malformed answer rather than a coarser one.
   * Relaying the raw object would put a passage on the wire that the context
   * schema will later drop, silently, one layer further from anybody who could
   * fix it.
   */
  if (method === 'passage.set') {
    const { passage } = parsed.data as { passage: Passage | null }
    canvas.point(moduleId, passage)
    return succeeded(method, { passage })
  }

  /*
   * A place in a change's code: the passage's act on a commit instead of a
   * file. `parsed.data` and never `rawParams`, for the passage's reason — the
   * schema is what refuses a path that climbs out of a checkout and a range
   * that ends before it starts. The answer is the canvas's outcome, which is
   * `ok: true` whether or not it was taken: `not-selected` is an answer, not a
   * fault in the call.
   */
  if (method === 'location.set') {
    const { location, intent } = parsed.data as { location: CodeLocation | null; intent?: LocationIntent }
    return succeeded(method, canvas.locate(moduleId, location, intent))
  }

  /*
   * A web address handed to the canvas, for whichever container shows pages.
   * `parsed.data` and never `rawParams`: the schema is what refuses a scheme
   * other than https: (or http: to this machine) and an address carrying a
   * credential. Every outcome is `ok: true`; `offered` is an answer, not a fault.
   */
  if (method === 'address.open') {
    const { url, title, intent, slot } = parsed.data as { url: string; title?: string; intent?: AddressIntent; slot?: string }
    return succeeded(method, canvas.openAddress(moduleId, url, title, intent, slot))
  }

  /*
   * A container saying what it shows, which is the same act one step further
   * out and is answered the same way: held, relayed, and never declined,
   * because the canvas is not being asked to find anything — only to repeat a
   * module's own description of itself, attributed to it.
   *
   * `parsed.data` and never `rawParams`, for the reason `passage.set` gives:
   * the schema is the protocol's own, and it is what refuses a half-range
   * inside a document and a list past the bound. Relaying the raw object
   * would put in a row something the context schema will later drop.
   */
  if (method === 'showing.set') {
    const showing = parsed.data as Showing
    canvas.show(moduleId, showing)
    return succeeded(method, { showing })
  }

  /*
   * An event, handed to the canvas to deliver.
   *
   * A REFUSAL when it is not carried, rather than `ok: true` with a count of
   * zero, in the two cases where the host itself declined: a format it does not
   * know, and a payload that does not fit the format. Those are faults in the
   * call and the author needs the sentence. The rate limit refuses for the same
   * reason — an event silently not carried is indistinguishable, from inside
   * the sender, from an event nobody happened to be listening for.
   *
   * `delivered: 0` with `ok: true` is a different sentence and an honest one:
   * the event was fine, the host carried it, and nothing on this canvas
   * consumes that format. A module emitting into an empty room has not failed,
   * and telling it so would send its author looking for a bug in their payload.
   */
  /*
   * A module asking where its own filters should go.
   *
   * Unlike `selection.set` and `passage.set` above, this one CAN be declined,
   * and the difference is what is being asked for. Those two hand the canvas a
   * value to hold and repeat; this asks it to change a setting that belongs to
   * a container, is written down, and outlives the module's next reload. The
   * canvas has grounds — the container may be pinned, or not on the kehikko in
   * front of anybody — and a refusal it can explain is worth more than a
   * success that quietly did nothing.
   *
   * What comes back is what the canvas SETTLED on rather than what was asked
   * for, because those differ: a group the module is not currently offering is
   * dropped, and a group already on its resting option is not written down. A
   * module that assumed it got what it asked for would draw one thing and be
   * told another on the next context.
   */
  if (method === 'filters.set') {
    const { filters } = parsed.data as { filters: FilterChoice }
    const out = canvas.filter(moduleId, filters)
    return out.ok ? succeeded(method, { filters: out.filters }) : failed(out.error)
  }

  /*
   * A module asking the person which project.
   *
   * The only answer in this file that is not settled by the time this function
   * returns, and the `await` is the whole of the difference: `makeAsk` is
   * already async and returns whatever this gives it, so a promise here is a
   * response that goes out when the person has answered rather than when the
   * call arrived.
   *
   * It cannot fail, only decline — which is why there is no `ok: false` branch.
   * A host with no projects, a host that would rather not interrupt, and a
   * person who closed the dialog all come back `ok: true` with an outcome,
   * because every one of them is the host having understood the question and
   * answered it. `ok: false` would tell the module its call went wrong and send
   * its author looking for a fault in the params, of which there are none.
   */
  if (method === 'projects.pick') {
    return canvas.pickProject(moduleId).then((picked) => succeeded(method, picked))
  }

  /*
   * A module asking for containers to be folded or unfolded.
   *
   * Beside `view.goto` in kind: an act on the view, reported as an OUTCOME.
   * All four outcomes are `ok: true`, for the reason a declined walk is — the
   * call was understood, and "not during a drag" or "that module is not on
   * this kehikko" is an answer and not a fault in the params.
   *
   * `parsed.data`, which has both lists filled in (the schema defaults each
   * to `[]`) and has already refused a call naming none, or one id in both.
   */
  if (method === 'view.fold') {
    const call = parsed.data as { fold: string[]; unfold: string[] }
    return succeeded(method, canvas.fold(moduleId, call))
  }

  /*
   * A module asking for its own container to be shown large, or put back (protocol 2.58.0). An act
   * on the view like `view.fold`, answered with an outcome; to expand, only while the person's press
   * in its page is fresh (`how.pressed`, read when the call arrived).
   */
  if (method === 'view.expand') {
    const call = parsed.data as { expand: boolean }
    if (!canvas.expand) return succeeded(method, { outcome: 'declined', why: 'This canvas shows nothing large.' })
    return succeeded(method, canvas.expand(moduleId, call, how?.pressed === true))
  }

  /*
   * A module asking for its own settings to be opened at one setting (protocol 2.90.0): the page's
   * dialog, on the person's fresh press in its frame. Nothing is read or changed by the call.
   */
  if (method === 'settings.open') {
    const call = parsed.data as { key?: string }
    if (!canvas.openSettings) return succeeded(method, { outcome: 'declined', why: 'This canvas opens no settings.' })
    return succeeded(method, canvas.openSettings(moduleId, call, how?.pressed === true))
  }

  /* Protocol 2.205.0's native view, a page the desktop app draws in the frame: this host draws none yet. */
  if (method === 'view.native.open') return succeeded(method, { outcome: 'declined', why: 'This canvas draws no native view.' })
  if (method === 'view.native.place' || method === 'view.native.close') return succeeded(method, { outcome: 'no-such-surface' })

  if (method === 'activity.set') {
    const { items } = parsed.data as { items: ActivityItem[] }
    if (!canvas.activity) {
      return succeeded(method, { outcome: 'declined', taken: 0, why: 'This canvas holds no activity.' })
    }
    return succeeded(method, canvas.activity(moduleId, items))
  }

  if (method === 'events.emit') {
    const { extension, payload } = parsed.data as { extension: string; payload: unknown }
    const out = canvas.emit(moduleId, extension, payload)
    return out.ok ? succeeded(method, { delivered: out.delivered }) : failed(out.error)
  }

  const target = parsed.data as { epic?: string; step?: number; ref?: string; parts?: string[]; kehikko?: string; project?: string; show?: ShowAsk }

  /* With `parts` or `kehikko` (always with an epic: the protocol's schema
     refuses them alone) the canvas has more to check than an epic, and says
     what came of it. A host before 1.4.0 strips both and takes the epic only.
     `project` and `show` (2.28.0) go the same way, with who asked: the canvas
     holds them to the module's `declares.navigates` and a person's press. */
  const further = target.parts !== undefined || target.kehikko !== undefined || target.project !== undefined || target.show !== undefined
  if (target.epic && further) {
    const went = canvas.goto(
      {
        epic: target.epic,
        ...(target.parts !== undefined ? { parts: target.parts } : {}),
        ...(target.kehikko !== undefined ? { kehikko: target.kehikko } : {}),
        ...(target.project !== undefined ? { project: target.project } : {}),
        ...(target.show !== undefined ? { show: target.show } : {}),
      },
      moduleId,
    )
    return went instanceof Promise ? went.then((answer) => succeeded(method, answer)) : succeeded(method, went)
  }

  /*
   * `view.goto` reports an OUTCOME, and the protocol gives the outcome a shape
   * for a reason worth honouring: `ok: false` here would tell a module its call
   * went wrong, when what actually happened is that the call was understood and
   * the host said no. Those are different sentences and they send a person to
   * different places, so both of the branches below succeed and differ in
   * `outcome`.
   */
  if (target.epic) {
    canvas.showEpic(target.epic)
    /* With a step: the others are walked there, the way the asker went. */
    if (target.step !== undefined) canvas.walkStep?.({ epic: target.epic, step: target.step }, moduleId)
    /* `moved`, and not `no-such-target`: the canvas moved its subject and told
       every module. It did NOT verify that an epic by that name exists, because
       this host holds no epics and has nothing to check against — and
       `no-such-target` would be a claim it is in no position to make. */
    return succeeded(method, { outcome: 'moved', epic: target.epic, why: '' })
  }

  /* `declined`, which is the honest word. The ask was well-formed and this host
     is a canvas: nothing is open in it, so there is no page with anchors for a
     step or a reference to land on. (A step WITH its epic is walked to by the
     other containers, above: the host names the epic it is a step of.) A module told `no-such-target` would go
     looking for a target that was never the problem. */
  return succeeded(method, {
    outcome: 'declined',
    epic: null,
    why: 'This host is a canvas, not a document: nothing is open in it, so a step or a reference has nowhere to land. Name a space and the canvas goes there.',
  })
}

/**
 * The answer to a call the module's manifest did not ask for. Where the
 * protocol gives a method an outcome for "the host will not", that is the
 * answer — as `parts.set` is declined by the server; the rest fail with the
 * sentence.
 */
function notAskedFor(method: string, why: string): Answer {
  if (method === 'view.goto') return succeeded(method, { outcome: 'declined', epic: null, why })
  if (method === 'view.fold') return succeeded(method, { outcome: 'declined', folded: [], unfolded: [], why })
  if (method === 'view.expand') return succeeded(method, { outcome: 'declined', why })
  if (method === 'settings.open') return succeeded(method, { outcome: 'declined', why })
  if (method === 'projects.pick') return succeeded(method, { outcome: 'declined', project: null, why })
  if (method === 'messages.say') return succeeded(method, { outcome: 'declined', id: null, why })
  if (method === 'services.call') return succeeded(method, callDeclined(why))
  if (method === 'page.window') return succeeded(method, { outcome: 'declined', why })
  if (SPACE_EDIT_METHODS.has(method)) return succeeded(method, { outcome: 'declined', why })
  return failed(why)
}

/** A successful answer, held to the shape the protocol names for that method. */
function succeeded(method: string, data: unknown): Answer {
  const held = shaped(method, data)
  return held.ok ? { ok: true, data: held.data } : failed(held.why)
}

const failed = (error: string): Answer => ({ ok: false, reason: 'failed', error })
