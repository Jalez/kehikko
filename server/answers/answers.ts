import {
  LIMITS,
  METHOD_NAMES,
  METHODS,
  methodParams,
  spaceOfAsk,
  type PartsSetResult,
  type SpacesCreateResult,
  type ResponseFailureReason,
} from 'kehikot-module-protocol'
import { NO_TREE_SAID, readRuns, type SpaceAnswers } from './spaceAnswers.ts'
import {
  ANSWERED_BY_THE_SERVER,
  ANSWERED_BY_THE_VIEW,
  assertEveryMethodIsAnswered,
} from '../../src/shared/division.ts'
import { shaped } from '../../src/shared/shape.ts'
import type { Marked, Marking } from '../projects/dispositions.ts'
import { epicsIn, listEpicsView, readEpic, readLive, readParts } from '../projects/holdings.ts'
import { readSpaceSteps } from '../projects/spaceSteps.ts'
import { marksOf } from '../projects/dispositions.ts'
import { editIn, type PartsEdit } from '../../src/shared/parts.ts'
import { spaceStore } from '../base/spaceStore.ts'
import { hold } from '../../src/shared/grants.ts'
import { scopeOfParams, type Asker, type Scope, type ReadOne } from '../trackers/reading.ts'
import type { ReadBy } from '../trackers/readPlan.ts'
import type { Edit, Edited } from '../trackers/edit.ts'
import type { Source } from '../trackers/sources.ts'
import type { TrackerListing } from '../../src/shared/trackerSources.ts'
import type { ReadSince } from '../../src/shared/trackerAge.ts'
import type { MadeCheckout, PickedProject, RecordAddResult, RecordReadResult, ServiceProvider, StepsStatusResult, TrackerColumns, TrackerImage, TrackerReading, TrackerRefreshResult, TrafficNote, TrafficVia } from 'kehikot-module-protocol'
import type { TrafficDoor } from '../base/traffic.ts'

/**
 * The shared tracker reading, as this file needs it. Injected for `keep`'s
 * reason — this file decides, `server/trackers/reading.ts` reads — and so a
 * test can answer with rows it wrote.
 */
export interface TrackerDoor {
  get(root: string, scope: Scope, detail: 'summary' | 'detail', asker?: Asker): TrackerReading | { refused: string }
  /** The project's own sources, which are all an agent's question may name; see `Trackers.own`. */
  own(root: string): Promise<readonly Source[]>
  /** The project's reading has been loaded from disk (`Trackers.ready`): an async question waits for it. Absent in a test's stand-in. */
  ready?(root: string): Promise<void>
  refresh(root: string, scope: Scope, by: ReadBy): Promise<TrackerRefreshResult>
  /** The one item whose text an agent asked, read now if it is not held; see `Trackers.readOne`. Absent in a test's stand-in. */
  readOne?(root: string, ref: string): Promise<ReadOne>
  /** `live.get`'s four bags for one epic, from the reading, or null when it holds nothing for it. */
  live(root: string, epic: string): Record<string, unknown> | null
  /** `tracker.columns`: the boards of the project's sources and their columns. Absent in a test's stand-in. */
  columns?(root: string): TrackerColumns
  /** `tracker.image`: one picture of an item's text, fetched with the person's sign-in. Absent in a test's stand-in. */
  image?(root: string, ref: string, url: string): Promise<TrackerImage>
  /** The project's sources as a person is told them. Absent in a test's stand-in. */
  describe?(root: string): Promise<TrackerListing>
  /** One edit of the project's tracker sources; see `Trackers.edit`. */
  edit?(root: string, edit: Edit): Promise<Edited & { listing: TrackerListing }>
  /** When the project was last read whole, and what was read since; see `Trackers.freshness`. Absent in a test's stand-in. */
  freshness?(root: string): { fullAt: string | null; since: ReadSince[]; sinceCount: number }
}

/** The same for an agent's door, which cannot ask the reading without saying it is an agent (`Asker`). */
export type AgentTrackers = Omit<TrackerDoor, 'get' | 'live'> & {
  get(root: string, scope: Scope, detail: 'summary' | 'detail', asker: Asker & { by: 'agent' }): TrackerReading | { refused: string }
}

/**
 * What this host answers, and — much more of the file — what it does not.
 *
 * The protocol package names the questions and gives each one a shape a caller
 * must construct. It deliberately says nothing about what comes back, because
 * that is the host's material and two honest hosts differ in it. This file is
 * this host's material, and this host has none: it installs nothing, stores
 * nothing, and reads no tracker. Everything below is therefore an answer about
 * emptiness, and the whole design problem is that there are two completely
 * different kinds of emptiness and a module has to be able to tell them apart.
 *
 * ## "Nothing to show" and "not mine to say"
 *
 * **Nothing to show** is a successful answer whose content is empty. The host
 * looked in its own holdings, the holdings are empty, and the empty list is the
 * true answer. A module receiving it can draw "no epics yet" and get on with
 * its life. `epics.list` is this: this host holds no epics, so the list of
 * epics it holds is the empty list, and that is not an evasion.
 *
 * **Not mine to say** is a refusal. The host is not the authority on the
 * question at all, so there is no empty answer to give — an empty one would be
 * a claim, and a false one. What the trackers last reported is not this host's
 * to say, because this host does not read trackers; a `data: null` there would
 * tell a module "the trackers reported nothing", which is a different and
 * untrue sentence.
 *
 * Collapsing the two is the failure worth naming. A host that answered
 * everything with `ok: true, data: null` would be a host that never refuses and
 * never lies outright, and a module written against it would draw an empty
 * panel for a question nobody ever answered. `ok: false` with a sentence is
 * what stops that: the refusal reaches the module author's console with the
 * name of the call in it.
 *
 * ## Writes are refused rather than absorbed
 *
 * `stage.report` asks this host to record something. It cannot. The tempting
 * answer is `ok: true` — nothing breaks, the module's button turns green,
 * everybody is happy — and it is the worst answer available, because the module
 * now believes a report exists that does not. Every write this host cannot
 * perform is refused, with a sentence saying what did not happen.
 *
 * `events.emit` used to be the second of those and is no longer refused by
 * anybody: the protocol grew a message that carries an event into a frame, and
 * the call moved to the half of the host that HAS frames. The note where it
 * used to stand, further down, says what changed and why the answer did not
 * simply appear here.
 */

/** What one answer looks like before it becomes a `kehikot.response`. */
export type Answer =
  | { ok: true; data: unknown }
  | { ok: false; reason: ResponseFailureReason; error: string; declined?: 'host-too-old' }

/**
 * A successful answer, held to the shape the protocol names for that method.
 *
 * `shaped` returns the PARSED value, so a field the protocol gives a default
 * gets one. A host whose own answer does not fit says so as a `failed` rather
 * than sending it: an unreadable answer to the front door is worse than a
 * refusal, because a refusal has a sentence in it.
 */
export const nothingToShow = (method: string, data: unknown): Answer => {
  /* The same answer object is shaped once (big-projects): a view the host keeps per version of a project
     (`spaceStore.derive` — the spaces' tree, an epic's steps) is handed to every asker of that version, and holding it to
     the protocol's schema walked all of it again on every ask, the most of a `spaces.tree` on a project of a thousand
     spaces. Such a view is never changed after it is made (`spaceStore.isView`), so its shaped answer stands for as long
     as it does. Any other answer is shaped each time: it may be an object somebody changes. */
  const object = spaceStore.isView(data) ? (data as object) : null
  const known = object ? SHAPED.get(object)?.get(method) : undefined
  if (known) return known
  /* An answer worked out afresh on every ask, whose content seldom changes (the spaces' states, a thousand rows): its
     text is a fraction of the schema's walk, and the same text is the same shaped answer. The last few per method. */
  const text = !object && BY_TEXT.has(method) ? JSON.stringify(data) : null
  const byText = text !== null ? BY_TEXT.get(method)! : null
  const again = text !== null ? byText!.get(text) : undefined
  if (again) return again
  const held = shaped(method, data)
  const said: Answer = held.ok ? { ok: true, data: held.data } : { ok: false, reason: 'failed', error: held.why }
  if (text !== null) {
    byText!.set(text, said)
    if (byText!.size > 4) byText!.delete(byText!.keys().next().value!)
  }
  if (object) {
    const byMethod = SHAPED.get(object) ?? new Map<string, Answer>()
    byMethod.set(method, said)
    SHAPED.set(object, byMethod)
  }
  return said
}
/** Each answer object's shaped answer, by method: kept as long as the object is (`nothingToShow`). */
const SHAPED = new WeakMap<object, Map<string, Answer>>()
/** The methods whose shaped answers are kept by their text (`nothingToShow`), and the last few of each. */
const BY_TEXT = new Map<string, Map<string, Answer>>([['spaces.states', new Map()], ['spaces.links', new Map()]])
const notMineToSay = (error: string): Answer => ({ ok: false, reason: 'failed', error })
const NOTICE_FROM_A_PAGE = 'A notice goes from a module’s server to the session whose token asked it for something (askHost). A page has no such token.'
const TELL_FROM_A_PAGE = 'News to the sessions at a place goes from a module’s server (askHost, messages.tell). A page has no server to tell from.'
const NO_MESSAGES = 'This host was not given a record of messages to answer from.'
const OBSERVED_FROM_A_PAGE = 'A notice to a session found by its id goes from a module’s server (askHost, messages.notifySession). A page has no server to send from.'
const PLACE_FROM_A_PAGE = 'Where a session is filed is asked by a module’s server (askHost, sessions.placeOf). A page is told its own place in the context.'
const RESTART_FROM_A_PAGE = 'A held restart is let go by the work queue’s server (askHost, restart.release), which holds it.'
const NOTICES_FROM_A_PAGE = 'A module’s notice on a project’s board is posted, ended and read by its server (askHost). A page has no server to post from.'
const TASKS_FROM_A_PAGE = 'What became of a task is reported by the agent module’s server (askHost, tasks.report), which started it.'
const MESSAGES_FROM_A_PAGE = 'Messages are an agent session’s, sent and read by the module that runs it through its server (askHost). A page has no session.'

/* Which half answers what, and the check that nothing falls between them, live
   in `src/shared/division.ts` — one file, because the failure worth catching is a
   method that NEITHER half claims. This runs at load and throws. */
assertEveryMethodIsAnswered()

/**
 * The parameter schemas, as a Map.
 *
 * A `Map` rather than `methodParams[method]`, and the protocol package is
 * emphatic about why: a method name arrives from somebody else's program, and
 * `constructor` is a perfectly legal string. On a plain object that lookup
 * answers with a function — truthy, so the caller believes it holds a schema,
 * and the lie surfaces later as a TypeError somewhere nothing is catching. A
 * Map has no prototype chain to fall through.
 */
const params = new Map<string, (typeof methodParams)[keyof typeof methodParams]>(
  Object.entries(methodParams),
)

const answeredHere = new Set<string>(ANSWERED_BY_THE_SERVER)
const answeredByTheView = new Set<string>(ANSWERED_BY_THE_VIEW)

/**
 * Where an edit of an epic's parts goes: `parts.set`.
 *
 * Injected for `mark`'s reason — this file decides, `editParts` in
 * `holdings.ts` writes, and the server tells every page — and with one more
 * question, which is new in this file: `may`.
 *
 * ## The first method this host held to its grant
 *
 * A manifest's `declares.uses` lists the capabilities a module asks for, and
 * until this method nothing here read it: every registered module was
 * answered every method, and the list was what the page SHOWED a person
 * about a module. This one rewrites a file a person wrote, on behalf of every
 * module on the canvas, so it is answered only for a module whose manifest
 * asked — `METHODS['parts.set']`, the protocol's own word for the capability.
 * One that did not is declined with a sentence its author can act on. Every
 * other method is held the same way now: see `Grants` below.
 */
export interface PartsDoor {
  /** Whether this module's manifest, as the registry last read it, asks for the capability. */
  may(module: string, capability: string): boolean
  /** Make the edit in this project, and say what came of it. Told to every page by the server. */
  edit(root: string, epic: string, edit: PartsEdit, module: string): PartsSetResult
  /** Protocol 2.144.0, `spaces.create`: a new space at any depth (`[]` makes a top-level one), by the same writer and told the same way. Absent: declined. */
  create?(root: string, asked: { space: string[]; name: string; after?: string | null }, module: string): SpacesCreateResult
}

/**
 * Who may ask what: every method held to the capability the protocol files it
 * under (`METHODS`), for a module whose manifest asked for it in
 * `declares.uses`. The rule and its sentence are `hold` in
 * `src/shared/grants.ts`, shared with the canvas, which holds the methods it
 * answers the same way.
 *
 * Absent, nothing is held: a caller that gave no way to read a manifest is a
 * test of the decision table, not a host with modules.
 */
export interface Grants {
  /** Whether this module's manifest, as the registry last read it, asks for the capability. */
  may(module: string, capability: string): boolean
  /** A call answered though undeclared (`ANSWERED_UNDECLARED`), for one line in the log. */
  undeclared?(module: string, method: string, capability: string): void
}

/** The refusal for a call this module's manifest did not ask for, or null when it is to be answered. */
function kept(moduleId: string, method: string, grants: Grants | null): string | null {
  if (!grants) return null
  const held = hold(method, (capability) => grants.may(moduleId, capability))
  if (held.held) return held.why
  if ('undeclared' in held) grants.undeclared?.(moduleId, method, held.undeclared)
  return null
}

/**
 * What `answer` and `answerCall` are given besides the call itself: how to tell a module is
 * registered, which project the call stands in, and the doors each method's answer goes through.
 *
 * Every door is injected so this file stays a decision table rather than something that opens a
 * database or reads a tracker: everything here is testable by calling it. A door left out is
 * refused, declined or answered empty with the sentence that is true of a host given nothing.
 */
export interface AnswerDeps {
  /**
   * Whether this host has a module registered under an id. Asked rather than assumed, and it is the
   * caller's job to make that a lookup that does not fall through a prototype — see `callers` in
   * `server.ts`.
   */
  knownModule(id: string): boolean
  /**
   * Where a module's kept state goes.
   *
   * Injected, like `knownModule`, so this file stays a decision table rather
   * than something that opens a database. Everything here is testable by
   * calling it; a `Database` in the signature would mean a temp file per test
   * for the sake of one branch.
   */
  keep?: (module: string, state: string, kehikko: number | null, instance?: string | null) => boolean | void
  /**
   * Which project folder this call is about, or null.
   *
   * A parameter, and never an environment variable read in here. It used to be
   * the latter, and that made every epic answer be about one folder for the
   * life of the process, however many projects the person had open and
   * whichever one they were looking at.
   *
   * Null is the ordinary state and not a failure: a host with no project open,
   * a call from a frame on a project that has no `.kehikot/host/epics`, or a test that
   * has deliberately given it nothing. Every branch below already had to answer
   * for a host holding nothing, so null needs no new sentence.
   */
  root?: string | null
  /**
   * Where a disposition goes, and the news that one changed.
   *
   * Injected for `keep`'s reason: this file decides, and the server writes —
   * into `<project>/.kehikot/host/dispositions.json`, see
   * `server/projects/dispositions.ts` — and wakes every page standing in that project.
   * The default refuses, so a caller that gave nothing gets the sentence that is
   * true of it rather than a mark that went nowhere.
   */
  mark?: (module: string, root: string | null, marking: Marking) => Marked
  /** The shared tracker reading. Absent, the tracker methods are refused with a sentence saying so. */
  trackers?: TrackerDoor | null
  /** What a module's SERVER's question of the reading is held to (`Asker`). Absent: its page asked. */
  asker?: Asker | null
  /**
   * Where a module's report of its own write goes: `content.changed`.
   *
   * Injected for `mark`'s reason — this file decides, the server keeps the
   * list and wakes the pages; see `server/projects/content.ts`. Given the module that
   * asked, which is the source: a report names an epic and never whose
   * material it is. The default refuses, as `mark`'s does.
   */
  report?: ((module: string, root: string, epic: string | null) => void) | null
  /** Where `parts.set` goes, and who may ask. Absent, it is declined with a sentence saying so. */
  divide?: PartsDoor | null
  /** Who may ask what. Absent, nothing is held to a manifest. */
  grants?: Grants | null
  /**
   * The record of traffic (protocol 2.20.0), and which part of the module asked: its page through
   * the frame, or its server through `/host/server-ask`. Absent, the traffic methods are refused.
   */
  traffic?: { door: TrafficDoor; via: TrafficVia } | null
  /**
   * The person's projects in which this module keeps its own folder (`projects.mine`, protocol
   * 2.76.0; `server/projects/projectsMine.ts`). Absent, it is refused with a sentence saying so.
   */
  mine?: ((module: string) => PickedProject[]) | null
  /**
   * Who provides a service here (`services.find`, protocol 2.81.0; `server/modules/services.ts`): in the
   * project the call stands in, and whether each is placed on the kehikko it names. Absent, none.
   */
  services?: ((service: string, root: string | null, kehikko: string | null) => ServiceProvider[]) | null
  /**
   * Whose turn each step of an epic is (`steps.status`, protocol 2.119.0; `server/agents/stepStatus.ts`),
   * worked out on the ask: null when the project has no such epic. Absent, it is refused with a sentence.
   */
  /** Protocol 2.138.0: whose turn each loose step of a space's plans is, at any depth. */
  steps?: { status(root: string, space: readonly string[]): Promise<StepsStatusResult | null> } | null
  /**
   * A step's record (`record.add` / `record.read`, protocol 2.124.0; `server/agents/stepRecord.ts`), kept in
   * `frame.sqlite`. Absent, both are refused with a sentence.
   */
  records?: { add(root: string, module: string, params: unknown): Promise<RecordAddResult>; read(root: string, params: unknown): RecordReadResult } | null
  /**
   * The worktrees this host made for a project's spaces (`checkouts.list`, protocol 2.127.0;
   * `server/projects/checkoutCare.ts`). Absent, it is refused with a sentence.
   */
  checkouts?: { list(root: string): Promise<MadeCheckout[]> } | null
  /** The spaces' map, read, and the edits of a space's own record (`spaceAnswers.ts`). Absent, each is refused with a sentence. */
  spaces?: SpaceAnswers | null
}

/** A disposition kept nowhere: what `mark` says when the caller gave none. */
const markNowhere = (): Marked => ({
  ok: false,
  why: 'This host was not given anywhere to keep a disposition. Nothing was recorded.',
})

/** What a method's answer is made from: one call past the checks every call passes, and the doors with their defaults. */
type Asked = Required<Omit<AnswerDeps, 'knownModule' | 'grants'>> & {
  /** The module that asked, already checked against the registry. */
  module: string
  /** The call's params, parsed by the method's own schema. */
  params: unknown
  /**
   * Where this call's holdings are, if there are any.
   *
   * Checked per call rather than once at startup, because a refresh rewrites
   * those files underneath a running host, because `.kehikot/host/epics` can appear
   * under a project that did not have it a minute ago, and because which
   * project is being asked about is now a property of the call rather than of
   * the process.
   */
  dir: string | null
}

type ServerMethod = (typeof ANSWERED_BY_THE_SERVER)[number]

/* Unreachable through `answer`'s own checks: `answeredHere` and the table are the same list, and
   the load-time assertion above fails the process if they drift from the protocol's. Said rather
   than thrown, because a throw would turn a rename into a crash in a request handler. */
const UNANSWERED = 'This host claims to answer that method and does not.'

/**
 * Each method this half of the host answers, keyed by its name as the protocol's `METHODS` is: the
 * type holds it to `ANSWERED_BY_THE_SERVER`, so a method added there and not here does not compile.
 */
const ANSWERS: { readonly [M in ServerMethod]: (asked: Asked) => Answer } = {
  /**
   * The list, from the holdings when there are any.
   *
   * `{ epics: [] }` rather than `[]`, because the package gives this one answer
   * a shape and this is it. A host with nowhere to read from still answers the
   * empty list, and that is still true — it holds no epics, so the list of
   * epics it holds is empty. This is the one question where emptiness is honest
   * without a source, and a module can draw "no epics" from it and be right
   * either way.
   */
  /* The listing as a view kept per version (`spaceStore.derive`), so its shaped answer is made once per version too. */
  'epics.list': ({ dir }) => nothingToShow('epics.list', dir ? spaceStore.derive(dir, 'epics.list answer', () => ({ epics: listEpicsView(dir) })) : { epics: [] }),

  /**
   * One epic, or a refusal that does not describe its neighbours.
   *
   * The slug is not quoted back, and that is the protocol package's argument
   * rather than a bound: a refusal that names what it could not find is one
   * step from a refusal that names what it could, and a host whose "no such
   * epic" lists the epics that do exist has enumerated its holdings in an error
   * message. The habit of not quoting is what keeps that from being written.
   */
  'epic.get': ({ dir, params }) => {
    if (!dir) {
      return notMineToSay('This host holds no epics of its own, so there is nothing here under that name.')
    }
    const { epic } = params as { epic: string }
    const found = readEpic(dir, epic)
    if (!found) return notMineToSay('There is no epic here under that name.')
    return nothingToShow('epic.get', found)
  },

  /**
   * An epic's steps — from every module that provides them (protocol 2.21.0).
   *
   * A module that keeps steps publishes them in its own `steps.json`, and the
   * answer is the union: each step and phase saying which module provides it,
   * and the providers (`stepsListResult`). While the Journeys module has not
   * published, its record — or this host's own file — is read as one more
   * provider, marked `fallback`, so nothing changes for anybody mid-move. See
   * `server/projects/plans.ts`.
   *
   * An epic nobody has written steps for is `{ steps: [], … }`: the host
   * looked, and the empty list is the true answer.
   *
   * An epic written as a paper is neither. Its record carries `"steps": []`
   * and a `stepsFrom`, the steps are the paper's sections, and this host
   * cannot read a paper. Answering `{ steps: [] }` there is the lie this
   * host has told before — an epic with twenty sections reported as having no
   * steps — and it is a lie precisely because it is well-formed. So, while no
   * module provides any, that answer has **no `steps` at all**: `{ stepsFrom:
   * { projector, where, why } }`, the record's own field under its own name.
   */
  'steps.list': ({ dir, params, root }) => {
    if (!dir || !root) {
      return notMineToSay('This host holds no epics of its own, so there are no steps here to read.')
    }
    /* Protocol 2.138.0: the loose steps of a space's plans at any depth; `epic` is the older spelling of `space: [epic]`. */
    const space = spaceOfAsk(params as { space?: string[]; epic?: string })
    const said = space ? readSpaceSteps(root, space) : null
    if (said === null) return notMineToSay('There is no space here under that name.')
    return nothingToShow('steps.list', said)
  },

  /* Whose turn each step is (protocol 2.119.0): answered by `answerCall`, because the answer waits on what the
     agent modules say of their conversations. Reached here only by a caller that did not go through it. */
  'steps.status': () => notMineToSay('steps.status is answered when the agent modules have said what their conversations are doing; this host asks them in answerCall.'),

  /* A step's record (protocol 2.124.0): answered by `answerCall`, which waits on the token's place. */
  'record.add': () => notMineToSay('record.add is answered in answerCall, where a token is looked up.'),
  'record.read': () => notMineToSay('record.read is answered in answerCall.'),

  /* The worktrees this host made (protocol 2.127.0): answered by `answerCall`, which reads git. */
  'checkouts.list': () => notMineToSay('checkouts.list is answered in answerCall.'),

  /* The spaces' map (protocol 2.132.0): answered by `answerCall`, which waits on the step turns. */
  'spaces.tree': () => notMineToSay('spaces.tree is answered in answerCall.'),
  'spaces.links': () => notMineToSay('spaces.links is answered in answerCall.'),
  'spaces.states': () => notMineToSay('spaces.states is answered in answerCall.'),

  /**
   * An epic's parts, each with what the modules hold for it (protocol 2.21.0):
   * the list the page composes `context.parts` from, read by the same
   * function, with nothing picked — picking is a person's, on one screen.
   */
  'parts.get': ({ dir, params }) => {
    if (!dir) return notMineToSay('This host holds no epics of its own, so there are no parts here to read.')
    const { epic } = params as { epic: string }
    const parts = readParts(dir, epic)
    if (parts === null) return notMineToSay('There is no epic here under that name.')
    return nothingToShow('parts.get', {
      parts: parts.map((part) => ({
        id: part.id,
        heading: part.heading,
        refs: part.refs,
        picked: false,
        ...(part.files?.length ? { files: part.files } : {}),
        ...(part.documents?.length ? { documents: part.documents } : {}),
      })),
    })
  },

  /**
   * Why closed refs closed, for the project (protocol 2.21.0): the marks the
   * page is handed in `context.dispositions`, from the same file. A file that
   * will not read is no marks, as it is for the page.
   */
  'dispositions.get': ({ root }) => {
    if (!root) return notMineToSay('This call is standing in no project, so there are no dispositions to read.')
    return nothingToShow('dispositions.get', { dispositions: marksOf(root) })
  },

  /**
   * What the trackers last reported.
   *
   * Answered out of `.kehikot/host/state/`, which a refresh writes and nobody edits by
   * hand — so this host relays a reading rather than making a claim of its own.
   * `generated` travels with it and is the most important field in the answer:
   * tracker state with no date on it is last week presented as now.
   *
   * With nowhere to read from this stays a refusal rather than becoming an
   * empty answer. "The trackers reported nothing about this epic" is a claim
   * about GitHub and GitLab that a host reading no trackers cannot make.
   */
  'live.get': ({ dir, params, root, trackers }) => {
    if (!dir) {
      return notMineToSay(
        'This host does not read the trackers, so what they last reported is not this host\'s to say.',
      )
    }
    const { epic } = params as { epic: string }
    /* A compatibility view now: what an outside refresher once wrote into
       `state/`, with the shared reading laid over it, so a module still asking
       here sees the same states as one asking `tracker.get`. */
    const live = overlay(readLive(dir, epic), root && trackers ? trackers.live(root, epic) : null)
    if (!live) {
      /* The epic may be real and simply never refreshed. Either way nothing
         here has read a tracker about it, and empty bags would say they were
         read and found nothing. */
      return notMineToSay('Nothing has been read from the trackers for that epic.')
    }
    return nothingToShow('live.get', live)
  },

  /**
   * A module's own state, kept and handed back at the next greeting.
   *
   * The first write this host actually performs, and it is worth noticing how
   * small the thing being written is. The host does not parse it, does not
   * validate its contents past a length, and has no name for what is in it —
   * see `state.set` in the protocol package for why that opacity is the design
   * rather than laziness. A host that knew a module had "filters" would have
   * made every module's preferences the protocol's business.
   *
   * Keyed by the module that asked, which is the id already checked against the
   * registry at the top of `answer`. A module cannot write another's state
   * because it has no way to name one: the id comes from the registry, not from
   * the call.
   *
   * Protocol 2.51.0: for one CONTAINER, the module on the kehikko the call
   * names (`kehikko`) — the one the module was last told it is on. `keep`
   * answers `false` when the module is not on that kehikko: a module names its
   * own containers and nobody else's.
   *
   * Protocol 2.133.0: for the module's INSTANCE in a space — the one the call
   * names (`instance`), else the one its frame stands in (from the page). A
   * kehikko keeps only its arrangement; see `server/projects/instanceState.ts`.
   */
  'state.set': ({ module, params, keep }) => {
    /* Protocol 2.133.0: for the INSTANCE it names — this module in a space — when it names one. */
    const { state, kehikko, instance } = params as { state: string; kehikko?: number; instance?: string }
    const kept = keep(module, state, kehikko ?? null, instance ?? null)
    return nothingToShow('state.set', { kept: kept !== false })
  },

  /**
   * A person's verdict on why a ref closed, written into the project.
   *
   * The second write this host performs, and the one `stage.report` below is
   * not: a disposition has a place of its own beside the arrangement, one row
   * per ref, and nothing about keeping it asks this host to be a tracker. `by`
   * and `at` are filled in by the writer, never taken from the call — see
   * `server/projects/dispositions.ts`. A project-less call is refused with a sentence,
   * because a mark kept nowhere is the green button this file refuses.
   */
  'disposition.set': ({ module, params, root, mark }) => {
    const marking = params as Marking
    const done = mark(module, root, marking)
    if (!done.ok) return notMineToSay(done.why)
    return nothingToShow('disposition.set', { disposition: done.mark, changed: done.changed })
  },

  /**
   * What the trackers last said, from the one reading the host keeps per
   * project. Answered at once; what is not read yet comes back `pending`, and
   * `context.tracker` moves when it lands. See `server/trackers/reading.ts`.
   */
  'tracker.get': ({ params, root, trackers, asker }) => {
    if (!trackers) return notMineToSay('This host was not given a tracker reading to answer from.')
    if (!root) return notMineToSay('This call is standing in no project, so there is no tracker reading to answer from.')
    /* Protocol 2.137.0: a scope is a space's whole subtree (`epic` is that space; `parts` is no longer read). */
    const { detail, parts: _parts, ...scope } = params as { detail: 'summary' | 'detail'; parts?: boolean } & Parameters<typeof scopeOfParams>[0]
    const reading = trackers.get(root, scopeOfParams(scope), detail, asker ?? undefined)
    if ('refused' in reading) return notMineToSay(reading.refused)
    return nothingToShow('tracker.get', reading)
  },

  /**
   * The boards of the project's sources and their columns, from the same
   * reading. Answered at once; where each item stands is on its row.
   */
  'tracker.columns': ({ root, trackers }) => {
    if (!trackers?.columns) return notMineToSay('This host was not given a tracker reading to answer from.')
    if (!root) return notMineToSay('This call is standing in no project, so there is no tracker reading to answer from.')
    return nothingToShow('tracker.columns', trackers.columns(root))
  },

  /* Reachable only through `answer` called directly: the server sends this one
     through `answerCall`, because its answer waits on a tracker. */
  'tracker.refresh': () => notMineToSay('tracker.refresh is answered when the read lands; this host asked the wrong half of itself.'),

  /* Answered by `answerCall`, which fetches the picture with the person's sign-in; reached here
     only through `answer` called directly. */
  'tracker.image': () => notMineToSay(UNANSWERED),

  /**
   * A module's own material changed, and every container in the project is to
   * hear. Nothing is written and nothing is read: the host does not open a
   * module's files to see whether the report is true, any more than it opens
   * the file a passage points into. A report standing in no project is
   * refused with a sentence, because told to nobody is not told.
   */
  'content.changed': ({ module, params, root, report }) => {
    if (!report) return notMineToSay('This host was not given anybody to tell. Nothing was announced.')
    if (!root) return notMineToSay('This call is standing in no project, so there is nobody to tell that anything changed.')
    const { epic } = params as { epic?: string }
    report(module, root, epic ?? null)
    return nothingToShow('content.changed', { announced: true })
  },

  /**
   * One edit of an epic's list of parts. Every refusal is an ANSWER —
   * `declined`, with a sentence — and none is a failure: the protocol gives
   * this method four outcomes and all four are `ok: true`. A module that did
   * not ask for the capability, a call standing in no project and an epic that
   * is not one of the open project's are all "the host will not".
   */
  'parts.set': ({ module, params, root, divide }) => {
    const asked = params as { epic: string }
    const declined = (why: string) => nothingToShow('parts.set', { outcome: 'declined', parts: [], id: null, why })
    if (!divide) return declined('This host was not given anywhere to keep an epic’s parts. Nothing was changed.')
    if (!divide.may(module, METHODS['parts.set'])) {
      return declined(
        `This module’s manifest does not ask for ${METHODS['parts.set']} (declares.uses), so this host does not edit an epic’s parts for it.`,
      )
    }
    if (!root) return declined('This call is standing in no project, so there is no epic whose parts could be edited.')
    const edit = editIn(params)
    if (!edit) return declined('parts.set makes one edit: add, rename, move or remove.')
    return nothingToShow('parts.set', divide.edit(root, asked.epic, edit, module))
  },

  /**
   * Protocol 2.144.0: a new space in `space` (`[]`: a top-level one), at any depth, from a page on the person's press —
   * the same edit of the tree `edit_space`'s create makes, by the same writer (`editSpaces`), told the same way. Held to
   * `parts:set` (`METHODS['spaces.create']`) as every method is (`kept`); every other refusal is a `declined` answer with why.
   */
  'spaces.create': ({ module, params, root, divide }) => {
    const asked = params as { space: string[]; name: string; after?: string | null }
    const declined = (why: string) => nothingToShow('spaces.create', { outcome: 'declined', space: null, why })
    if (!divide?.create) return declined('This host was not given the tree of spaces to edit. Nothing was made.')
    if (!root) return declined('This call is standing in no project, so there is no tree to make a space in.')
    return nothingToShow('spaces.create', divide.create(root, asked, module))
  },
  /* Protocol 2.158.0: one edit of a space's sections at any depth, a page's or a server's alike (`spaceSections.ts`). */
  'spaces.sections': ({ params, root, spaces }) => nothingToShow('spaces.sections', root && spaces?.sections ? spaces.sections(root, params) : { outcome: 'declined', why: NO_TREE_SAID, section: null, sections: [] }),
  /* Protocol 2.159.0: a space's summary at any depth, a page's or a server's alike (`spaceSummary.ts`). */
  'spaces.describe': ({ params, root, spaces }) => nothingToShow('spaces.describe', root && spaces?.describe ? spaces.describe(root, params) : { outcome: 'declined', why: NO_TREE_SAID, summary: null }),
  /* Protocol 2.161.0: the runs spaces started under a space, at work and waiting, and the limits, from what is held (`spaceRuns.ts`). */
  'spaces.runs': ({ params, root, spaces }) => {
    const said = readRuns(spaces, root ?? null, params)
    return said ? nothingToShow('spaces.runs', said) : notMineToSay('This call is standing in no project, or this host was not given the runs its spaces started.')
  },

  /**
   * The record of traffic: the rows after a cursor, with the budgets and, asked with `sample`, the
   * connections on this host's processes. Held to `traffic:read` above like every method, so only a
   * module that shows traffic reads it. See `server/base/traffic.ts`.
   */
  'traffic.read': ({ params, traffic }) => {
    if (!traffic) return notMineToSay('This host keeps no record of traffic to read.')
    return nothingToShow('traffic.read', traffic.door.read(params as { since: number; limit: number; sample: boolean }))
  },

  /** A module's own calls, filed under it as the module's report and sanitized again. */
  'traffic.note': ({ module, params, traffic }) => {
    if (!traffic) return nothingToShow('traffic.note', { outcome: 'declined', taken: 0, why: 'This host keeps no record of traffic. Nothing was noted.' })
    const { calls } = params as { calls: TrafficNote[] }
    return nothingToShow('traffic.note', traffic.door.note(module, traffic.via, calls))
  },

  /**
   * The projects this module keeps its own folder in (protocol 2.76.0), held to `agents:message`
   * above like every method. Never the person's whole list: see `server/projects/projectsMine.ts`.
   */
  'projects.mine': ({ module, mine }) => {
    if (!mine) return notMineToSay('This host was not given the list of projects to answer from.')
    return nothingToShow('projects.mine', { projects: mine(module) })
  },

  /**
   * A write, refused. `ok: true` would cost nothing today and would mean a
   * module's button turning green over a report that exists nowhere — the
   * module believes work was filed, the person believes it was filed, and there
   * is no file. A refusal reaches the author's console with the call in it.
   */
  'stage.report': () =>
    notMineToSay(
      'This host has no store to file a stage report in. Nothing was recorded — and saying otherwise would have been the more useful lie.',
    ),

  /**
   * The refusal that was answered, and the one worth reading the protocol
   * against. It is not here any more, and this note is what it left behind.
   *
   * ## What it used to say, because the reasoning was right
   *
   * `events.emit` is how a module sends a notification or a report of its own
   * calls to whichever other module consumes that format. This host could do
   * every part of that except the last: it could check the extension was one it
   * knew, it could validate the payload against the format's own schema, it
   * knew from each manifest which modules `consume` the name — and then there
   * was no message to deliver it with. The wire had eight messages and none of
   * them carried an extension payload from a host to a module. So the honest
   * answer was a refusal that said what had not happened, and it stood here as
   * this host's principal piece of feedback on the protocol itself.
   *
   * ## What changed
   *
   * The protocol grew the ninth message. `kehikot.event` carries an extension
   * payload from the host into a frame — unanswered, with no correlation id,
   * because a host that waited for acknowledgement could be hung by a container
   * nobody is looking at. The gap this refusal named is closed, and the refusal
   * is gone rather than being left in place with a comment saying it is stale.
   *
   * ## Why the answer did not simply appear here instead
   *
   * Because delivery is not a thing this half of the host can do. Every frame
   * on this canvas is a window in the browser, and the server has never held a
   * window handle. `events.emit` therefore moved to the VIEW — see
   * `ANSWERED_BY_THE_VIEW` in `src/shared/division.ts`, and `src/host/events.ts`
   * for the deciding — and it is answered in the same place and for the same
   * reason as `selection.set`: the canvas is what has the frames.
   *
   * The two checks moved with it, unchanged, because they were correct. They
   * travel WITH the sending rather than being left behind as a server-side
   * pre-flight, so that the thing that validates and the thing that delivers
   * are one thing and cannot drift into disagreeing about what is deliverable.
   * A call arriving here now is the canvas having forwarded something it should
   * have kept, and the guard at the top of `answer` says exactly that.
   */

  /**
   * Messages between agent sessions (protocol 2.41.0) are a SESSION's, sent and
   * read by the module that runs it from its server, where `/host/server-ask`
   * hands them to `server/messages/messageRoutes.ts` before this table is reached. A page
   * has no session to send from, so it is told so: `declined` for a send, a
   * refusal for a read (whose answer has no outcome).
   */
  'messages.send': () => nothingToShow('messages.send', { outcome: 'declined', why: MESSAGES_FROM_A_PAGE }),
  'messages.read': () => notMineToSay(MESSAGES_FROM_A_PAGE),
  'messages.peek': () => notMineToSay(MESSAGES_FROM_A_PAGE),
  /* Protocol 2.50.0: answered from the record by `/host/call` before this
     table (`pageAnswer` in `server/messages/messageRoutes.ts`); reached only by a
     caller that gave no record. */
  'messages.mine': () => notMineToSay(NO_MESSAGES),
  'messages.post': () => nothingToShow('messages.post', { outcome: 'declined', why: NO_MESSAGES }),
  /* Protocol 2.54.0: a module's server's notice to the session that asked it;
     `/host/server-ask` hands it to `server/messages/messageRoutes.ts`. A page is no asker. */
  'messages.notify': () => nothingToShow('messages.notify', { outcome: 'declined', why: NOTICE_FROM_A_PAGE }),
  /* Protocol 2.75.0: a module's server's news to the sessions at a place;
     `/host/server-ask` hands it to `server/messages/messageRoutes.ts`. A page tells no one. */
  'messages.tell': () => nothingToShow('messages.tell', { outcome: 'declined', why: TELL_FROM_A_PAGE }),
  /* Protocol 2.81.0: a module's server's notice to one session found by its
     id; `/host/server-ask` hands it to `server/messages/messageRoutes.ts`. */
  'messages.notifySession': () => nothingToShow('messages.notifySession', { outcome: 'declined', why: OBSERVED_FROM_A_PAGE }),
  /* Protocol 2.85.0: answered by `/host/server-ask` (`serverAsk.ts`), which can wait on a module. */
  'sessions.placeOf': () => notMineToSay(PLACE_FROM_A_PAGE),
  /* Protocol 2.99.0: answered by `/host/server-ask` (`serverAsk.ts`), for a task this host handed the module. */
  /* Protocol 2.114.0: the module's own, from its server (`/host/server-ask`, `server/notices/`). */
  'notices.post': () => nothingToShow('notices.post', { outcome: 'declined', id: null, until: null, why: NOTICES_FROM_A_PAGE }),
  'notices.end': () => nothingToShow('notices.end', { outcome: 'declined', why: NOTICES_FROM_A_PAGE }),
  'notices.read': () => notMineToSay(NOTICES_FROM_A_PAGE),
  'tasks.report': () => notMineToSay(TASKS_FROM_A_PAGE),
  /* Protocol 2.110.0: answered by `/host/server-ask` (`serverAsk.ts`), for a restart this host asked a work queue to hold. */
  'restart.release': () => notMineToSay(RESTART_FROM_A_PAGE),
  /* Protocol 2.81.0: who provides a service here, with each descriptor. */
  'services.find': ({ params, root, services }) => {
    const { service, kehikko } = params as { service: string; kehikko?: string }
    return nothingToShow('services.find', { providers: services ? services(service, root, kehikko ?? null) : [] })
  },
}

/** The table's entry for a method, through `Object.hasOwn`: a name arrives from somebody else's program (see `params`). */
const answerFor = (method: string): ((asked: Asked) => Answer) | null =>
  Object.hasOwn(ANSWERS, method) ? ANSWERS[method as ServerMethod] : null

/**
 * Answer one call.
 *
 * `knownModule` is asked rather than assumed (see `AnswerDeps`). A module the host no longer has is
 * the ordinary case of somebody removing a registration while a frame was still open, and it earns
 * `unknown-module` rather than `failed`: "ask again" and "never" are different futures and the
 * module's code should not have to read English to tell them apart.
 *
 * What every call passes is checked here, in order — registered, this half's method, held to the
 * manifest, params that parse — and the method's own answer is its entry in `ANSWERS`.
 */
export function answer(moduleId: string, method: string, rawParams: unknown, deps: AnswerDeps): Answer {
  const { knownModule, grants = null } = deps
  if (!knownModule(moduleId)) {
    return {
      ok: false,
      reason: 'unknown-module',
      /* The module's own id is quoted back, and it is the one string from the
         caller that appears in an answer. It is bounded by MODULE_ID having
         matched on the way in — 64 characters of lowercase — so there is no
         document to round-trip here. */
      error: `This host has no module registered as ${moduleId}. Its registration may have been removed while its frame was open.`,
    }
  }

  if (answeredByTheView.has(method)) {
    /* Reachable only if the canvas forwarded something it should have kept.
       Named plainly rather than dressed as an unknown method, because the fault
       is the host's and the sentence goes to the module author's console. */
    return notMineToSay(
      `${method} is answered by the canvas, not by the host's server. This host forwarded it to the wrong side of itself.`,
    )
  }

  if (!answeredHere.has(method)) {
    /* The method name is NOT quoted back. It is bounded at LIMITS.METHOD on the
       way in, so quoting it would be safe — and it is still not worth it: a
       module asking for a method that does not exist already knows what it
       asked for, and a host that echoes strangers' strings by habit is a host
       that will echo an unbounded one the day somebody adds a field without a
       max. The habit is the thing being avoided. */
    /* `declined: 'host-too-old'` (protocol 2.22.0): every method this host
       knows is answered, so one it does not is newer than it — or a typo,
       which the module's own copy of the protocol tells apart (`tooOldOf`): it
       says `host-too-old`, with the version, only for a method it knows. A
       reader before 2.22.0 strips the word and sees `unknown-method`. */
    return {
      ok: false,
      reason: 'unknown-method',
      declined: 'host-too-old',
      error: `This host speaks ${METHOD_NAMES.length} methods and that is not one of them. A newer Kehikot may answer it.`,
    }
  }

  const schema = params.get(method)
  if (!schema) {
    return notMineToSay('This host has no parameter schema for a method it claims to answer.')
  }

  /* Before the params are read: what a module did not ask for is not looked
     at. `parts.set` answers for itself in `ANSWERS`, because the protocol gives its
     refusal an outcome (`declined`) rather than a failure. */
  if (method !== 'parts.set') {
    const why = kept(moduleId, method, grants)
    if (why) return notMineToSay(why)
  }

  const parsed = schema.safeParse(rawParams ?? {})
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const where = issue?.path.length ? issue.path.join('.') : 'params'
    return {
      ok: false,
      reason: 'failed',
      /* The zod message, and not the value that failed. zod's own enum and
         literal messages echo what they were given, which is how twenty
         thousand characters of somebody's bad input became twenty thousand
         characters of a row under their own name in the implementation this
         protocol was distilled from. `where` is a path built from the schema,
         not from the input, so it is the host's own string. */
      error: `${method} was called with something this host will not accept: ${where} — ${clip(issue?.message ?? 'malformed')}.`,
    }
  }

  const answerIt = answerFor(method)
  if (!answerIt) return notMineToSay(UNANSWERED)
  const root = deps.root ?? null
  return answerIt({
    module: moduleId,
    params: parsed.data,
    dir: epicsIn(root),
    root,
    keep: deps.keep ?? (() => {}),
    mark: deps.mark ?? markNowhere,
    trackers: deps.trackers ?? null,
    asker: deps.asker ?? null,
    report: deps.report ?? null,
    divide: deps.divide ?? null,
    traffic: deps.traffic ?? null,
    mine: deps.mine ?? null,
    services: deps.services ?? null,
    steps: deps.steps ?? null,
    records: deps.records ?? null,
    checkouts: deps.checkouts ?? null,
    spaces: deps.spaces ?? null,
  })
}

/**
 * Keep a sentence inside the bound the protocol puts on a refusal.
 *
 * Applied to text that came from zod rather than from the host, because zod's
 * messages quote what they were given. Clipping is right for a sentence and
 * wrong for a ref — a clipped sentence is still the sentence, a clipped ref is
 * a different ref — and this is only ever used on sentences.
 */
function clip(sentence: string): string {
  const room = LIMITS.REASON - 120
  return sentence.length > room ? `${sentence.slice(0, room)}…` : sentence
}

/** The state file's bags with the reading's laid over them, newest `generated` winning, and the links of both. */
function overlay(
  file: Record<string, unknown> | null,
  reading: Record<string, unknown> | null,
): Record<string, unknown> | null {
  if (!reading) return file
  if (!file) return reading
  const out: Record<string, unknown> = { ...file }
  for (const bag of ['issues', 'mrs', 'ghIssues', 'ghPrs']) {
    const was = file[bag]
    const now = reading[bag]
    out[bag] = {
      ...(was && typeof was === 'object' && !Array.isArray(was) ? was : {}),
      ...(now && typeof now === 'object' && !Array.isArray(now) ? now : {}),
    }
  }
  /* Which change delivers which issue: both say, and neither knows all of it —
     the file holds changes the reading never read, the reading ones newer than
     the file. Each issue gets the numbers of both. */
  for (const map of ['links', 'ghLinks']) {
    const merged: Record<string, unknown[]> = {}
    for (const from of [file[map], reading[map]]) {
      if (!from || typeof from !== 'object' || Array.isArray(from)) continue
      for (const [issue, changes] of Object.entries(from)) {
        if (Array.isArray(changes)) merged[issue] = [...new Set([...(merged[issue] ?? []), ...changes])]
      }
    }
    out[map] = merged
  }
  const a = typeof file.generated === 'string' ? file.generated : ''
  const b = typeof reading.generated === 'string' ? reading.generated : ''
  out.generated = a > b ? a : b
  return out
}

/** The worktrees this host made for the project's spaces (protocol 2.127.0): held to the manifest and the params as every call is. */
async function answerCheckouts(moduleId: string, rawParams: unknown, deps: AnswerDeps): Promise<Answer> {
  const why = kept(moduleId, 'checkouts.list', deps.grants ?? null)
  if (why) return notMineToSay(why)
  const asked = params.get('checkouts.list')!.safeParse(rawParams ?? {})
  if (!asked.success) return answer(moduleId, 'checkouts.list', rawParams, deps)
  if (!deps.checkouts) return notMineToSay('This host was not given the worktrees it made.')
  if (!deps.root) return notMineToSay('This call is standing in no project, so there are no worktrees of its spaces to list.')
  return nothingToShow('checkouts.list', { checkouts: await deps.checkouts.list(deps.root) })
}

/** The spaces' map, read (protocol 2.132.0): held to the manifest and the params as every call is. */
async function answerSpaces(moduleId: string, method: 'spaces.tree' | 'spaces.links' | 'spaces.states', rawParams: unknown, deps: AnswerDeps): Promise<Answer> {
  const why = kept(moduleId, method, deps.grants ?? null)
  if (why) return notMineToSay(why)
  const asked = params.get(method)!.safeParse(rawParams ?? {})
  if (!asked.success) return answer(moduleId, method, rawParams, deps)
  if (!deps.spaces) return notMineToSay('This host was not given the spaces’ map to read.')
  const said = deps.root
    ? method === 'spaces.tree'
      ? deps.spaces.tree(deps.root)
      : method === 'spaces.links'
        ? deps.spaces.links(deps.root)
        : await deps.spaces.states(deps.root, (asked.data as { space?: string[] }).space)
    : null
  if (said === null) return notMineToSay('This call is standing in no project, so it has no spaces.')
  return nothingToShow(method, said)
}

/**
 * Answer one call, waiting where the answer waits on something.
 *
 * `answer` stays synchronous — it is a decision table, and every test of it
 * calls it as one. The one method whose answer arrives later, `tracker.refresh`,
 * is answered here after the same checks `answer` makes, and everything else
 * is handed straight to it.
 */
export async function answerCall(moduleId: string, method: string, rawParams: unknown, deps: AnswerDeps): Promise<Answer> {
  const { knownModule, grants = null, trackers = null } = deps
  const root = deps.root ?? null
  if (method === 'tracker.image' && knownModule(moduleId)) {
    /* A picture is fetched with the person's sign-in, which only this process holds: answered here,
       and declined (never an error) in the protocol's own words when it cannot be. */
    const why = kept(moduleId, method, grants)
    if (why) return notMineToSay(why)
    const asked = params.get(method)!.safeParse(rawParams ?? {})
    if (!asked.success) return answer(moduleId, method, rawParams, deps)
    if (!trackers?.image) return notMineToSay('This host was not given a tracker reading to fetch a picture through.')
    if (!root) return nothingToShow('tracker.image', { outcome: 'declined', why: 'host' })
    const { ref, url } = asked.data as { ref: string; url: string }
    return nothingToShow('tracker.image', await trackers.image(root, ref, url))
  }
  if (method === 'steps.status' && knownModule(moduleId)) {
    /* Whose turn each step is (protocol 2.119.0): worked out now from what is live, and kept nowhere. Held to
       the manifest and the params exactly as `answer` holds every call. */
    const why = kept(moduleId, method, grants)
    if (why) return notMineToSay(why)
    const asked = params.get(method)!.safeParse(rawParams ?? {})
    if (!asked.success) return answer(moduleId, method, rawParams, deps)
    if (!deps.steps) return notMineToSay('This host was not given a way to work out whose turn a step is.')
    if (!epicsIn(root)) return notMineToSay('This host holds no epics of its own, so there are no steps here to read.')
    const space = spaceOfAsk(asked.data as { space?: string[]; epic?: string })
    const said = space ? await deps.steps.status(root!, space) : null
    if (said === null) return notMineToSay('There is no space here under that name.')
    return nothingToShow('steps.status', said)
  }
  if ((method === 'record.add' || method === 'record.read') && knownModule(moduleId)) {
    /* A step's record (protocol 2.124.0): held to the manifest and the params as every call is; a token waits on its place. */
    const why = kept(moduleId, method, grants)
    if (why) return notMineToSay(why)
    const asked = params.get(method)!.safeParse(rawParams ?? {})
    if (!asked.success) return answer(moduleId, method, rawParams, deps)
    if (!deps.records) return notMineToSay('This host was not given a record of steps to keep.')
    if (!root) return notMineToSay('This call is standing in no project, so there is no step record here.')
    try {
      return method === 'record.add'
        ? nothingToShow('record.add', await deps.records.add(root, moduleId, asked.data))
        : nothingToShow('record.read', deps.records.read(root, asked.data))
    } catch (error) {
      return notMineToSay(clip(error instanceof Error ? error.message : String(error)))
    }
  }
  if (method === 'checkouts.list' && knownModule(moduleId)) return answerCheckouts(moduleId, rawParams, deps)
  if ((method === 'spaces.tree' || method === 'spaces.links' || method === 'spaces.states') && knownModule(moduleId)) return answerSpaces(moduleId, method, rawParams, deps)
  if (method !== 'tracker.refresh' || !knownModule(moduleId)) {
    return answer(moduleId, method, rawParams, deps)
  }
  /* A refresh spends the person's rate limit for everybody: declined, in the
     outcome the protocol gives it, for a module that did not ask. */
  const why = kept(moduleId, method, grants)
  if (why) return nothingToShow('tracker.refresh', { outcome: 'declined', at: null, why })
  const parsed = params.get(method)!.safeParse(rawParams ?? {})
  if (!parsed.success) return answer(moduleId, method, rawParams, deps)
  if (!trackers) return notMineToSay('This host was not given a tracker reading to refresh.')
  if (!root) {
    return nothingToShow('tracker.refresh', {
      outcome: 'declined',
      at: null,
      why: 'This call is standing in no project, so there is nothing to read.',
    })
  }
  const result = await trackers.refresh(root, scopeOfParams(parsed.data as Parameters<typeof scopeOfParams>[0]), 'asked')
  return nothingToShow('tracker.refresh', result)
}
