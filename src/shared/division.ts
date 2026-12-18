import { LIMITS, METHOD_NAMES } from 'kehikot-module-protocol'

import { hold } from './grants.ts'

/**
 * Which half of the host answers which method — and the check that nothing
 * falls between them.
 *
 * The host is two programs: a server that knows what is registered, and a page
 * that is the canvas. Most methods a module can call are about the host's
 * material and are answered by the server. Three are about the host's VIEW —
 * `view.goto` asks the host to show something, `selection.set` changes what
 * every container is told, and `events.emit` has to reach a frame — and none of
 * those is a thing a server has. So the canvas answers those, in the browser,
 * where the frames are.
 *
 * Both lists live in this one file rather than each half keeping its own,
 * because the failure worth catching is a method that neither half answers.
 * With two separate lists, that method gets `unknown-method` from the server —
 * a refusal that means "never, this does not exist", sent about a call that is
 * perfectly well-formed, to an author who cannot see the host's code. With one
 * file, it fails at startup with the method's name in the message.
 *
 * This matters more than it usually would because the protocol package is under
 * active development beside this host. A method renamed there and not here is
 * the exact shape of the bug above.
 */

export const ANSWERED_BY_THE_SERVER = [
  'epics.list',
  'epic.get',
  'steps.list',
  /* Whose turn each step is (protocol 2.119.0): from the plans, this host's record of what it started for a step,
     what the agent modules say of those conversations now and the tracker reading. See `server/agents/stepStatus.ts`. */
  'steps.status',
  /* A step's record (protocol 2.124.0): kept by the server in `frame.sqlite`, per project. See `server/agents/stepRecord.ts`. */
  'record.add',
  'record.read',
  /* The worktrees this host made for a project's spaces (protocol 2.127.0): its rows in `frame.sqlite` and git. A
     module's SERVER asks it (the one that keeps worktrees). See `server/projects/checkoutCare.ts`. */
  'checkouts.list',
  /* The spaces' map read by a module (protocol 2.132.0): the tree, the links and every space's state, from the
     project's files and what the server holds live (the Inbox, the parent spaces). See `server/answers/spaceMap.ts`. */
  'spaces.tree',
  'spaces.links',
  'spaces.states',
  /* Protocol 2.161.0: the runs spaces started, at work and waiting, and the limits: the orchestration's own store in
     `frame.sqlite`, which only the server holds. See `server/agents/orchestrator/spaceRuns.ts`. */
  'spaces.runs',
  'live.get',
  'stage.report',
  /* A module's own kept state. Storage, so the half that has a database. */
  'state.set',
  /* A verdict on why a ref closed, written into the project's folder — which
     only the server can name, from the project id the page relays. The page
     hears about it afterwards the way it hears about an agent's write: a wake,
     and a re-read. See `server/projects/dispositions.ts`. */
  'disposition.set',
  /* The shared tracker reading. The server holds the person's CLIs and the
     project's reading, and `tracker.refresh` waits on a tracker, which only a
     process can do. See `server/trackers/reading.ts`. */
  'tracker.get',
  'tracker.refresh',
  'tracker.columns',
  'tracker.image',
  /* The pictures a change's CI took (protocol 2.191.0): downloaded with the person's sign-in, on their press. See
     `server/trackers/shots.ts`. */
  'tracker.shots',
  'tracker.shotsOpen',
  'tracker.shot',
  /* A module saying its own material changed. The server keeps who changed
     what per project and tells every page standing in it — the asking page
     included, which hears it the way it hears an agent's write. See
     `server/projects/content.ts`. */
  'content.changed',
  /* One edit of an epic's list of parts: a write into the epic's own file in
     the project's folder, which only the server can name — the same reason
     `disposition.set` is here. The page hears of it as it hears of any write
     to an epic: `context.content` moves and the epics are read again. See
     `editParts` in `server/projects/holdings.ts`. */
  'parts.set',
  /* Protocol 2.144.0: a new space at any depth, from a page on the person's press — the same write into the
     project's tree, which only the server makes (`spacesCreate` in server.ts, by `editSpaces`). */
  'spaces.create',
  /* Protocol 2.158.0: one edit of a space's sections, from a page or a server — a write into the project's tree, which
     only the server makes (`spaceSections.ts`, by `editSpaces`). */
  'spaces.sections',
  /* Protocol 2.159.0: a space's summary, from a page or a server — a write into the project's tree, which only the
     server makes (`spaceSummary.ts`, by `editSpaces`). */
  'spaces.describe',
  /* The record of traffic (protocol 2.20.0) is this process's: it is what
     made and received the calls. See `server/base/traffic.ts`. */
  'traffic.read',
  'traffic.note',
  /* An epic's parts and the project's dispositions by name (protocol 2.21.0):
     what the page is handed in `context.parts` and `context.dispositions`,
     read from the same files, for a module's server, which has no frame. See
     `readParts` in `server/projects/holdings.ts` and `server/projects/dispositions.ts`. */
  'parts.get',
  'dispositions.get',
  /* Messages between agent sessions (protocol 2.41.0): the record is the
     server's (`server/messages/agentMessages.ts`), and a module's SERVER asks them for a
     session its token names (`server/messages/messageRoutes.ts`). A page has no session:
     `answer` declines them there. */
  'messages.send',
  'messages.read',
  /* Protocol 2.163.0: several sessions' reads in one server question (`server/messages/peekAnswer.ts`). */
  'messages.peek',
  /* Protocol 2.50.0: a module's page reads what is addressed to it and posts
     in its own name. The record is the server's; `/host/call` hands both to
     `server/messages/messageRoutes.ts` (`pageAnswer`) before `answer` is reached. */
  'messages.mine',
  'messages.post',
  /* Protocol 2.54.0: a module's SERVER tells the one session whose token asked
     it how that came out (`notify` in `server/messages/messageRoutes.ts`). A page has no
     asker's token: `answer` declines it there. */
  'messages.notify',
  /* Protocol 2.194.0: the same SERVER takes such a notice back while the session was not handed it (`server/messages/withdraw.ts`). */
  'messages.withdraw',
  /* Protocol 2.75.0: a module's SERVER tells every session at a place its own
     news (`tell` in `server/messages/messageRoutes.ts`), at most one a minute to each
     session, the rest merged. A page has no project to name: `answer`
     declines it there. */
  'messages.tell',
  /* Protocol 2.76.0: the projects the asking module keeps its folder in,
     from the person's list in the server's database. See
     `server/projects/projectsMine.ts`. */
  'projects.mine',
  /* Protocol 2.81.0: a module's SERVER tells one session found by its own id
     (`notifySession` in `server/messages/messageRoutes.ts`). A page watches nothing:
     `answer` declines it there. */
  'messages.notifySession',
  /* Protocol 2.81.0: who provides a service here, from the last sweep's
     manifests and the kehikko's placements. See `server/modules/services.ts`. */
  'services.find',
  /* Protocol 2.85.0: the place a session is filed under, by its own id, from
     the records the door reads (`placeOfSession` in `server/agents/placeRoutes.ts`).
     A module's SERVER asks it; `answer` declines it from a page. */
  'sessions.placeOf',
  /* Protocol 2.99.0: what became of a task an agent module accepted, from its
     SERVER (`/host/server-ask`, `taskReported` in `server/server.ts`); `answer`
     declines it from a page. */
  'tasks.report',
  /* Protocol 2.192.0: when an agent module's sessions last made a tool call, from its SERVER (`server/messages/toolReports.ts`). */
  'sessions.tools',
  /* 2.110.0: a restart this host asked a work queue to hold may go, or was cancelled: the queue's server asks, through `/host/server-ask`. */
  'restart.release',
  /* Protocol 2.114.0: a module's own notice on a project's board, ended, and the board for one of its sessions, from its
     SERVER (`server/notices/noticeRoutes.ts`); `answer` declines them from a page. */
  'notices.post',
  'notices.end',
  'notices.read',
] as const

/**
 * The methods that are about the VIEW rather than about material.
 *
 * `view.goto` asks the host to show something. `selection.set` says what the
 * person has picked out, which becomes part of the context every framed module
 * receives — and context is composed by the canvas.
 *
 * `selection.set` is answered here even though it is also written down, and the
 * ORDER is what makes it a view method: the canvas changes, every module is
 * told, and the storing happens afterwards through the same debounced path that
 * stores an arrangement. A selection that waited for a round trip before the
 * other containers heard about it would put a visible delay on a click for no gain —
 * nothing is lost if the write lands a moment later, and the person is looking
 * at the result either way.
 *
 * ## `passage.set` is here for exactly the reason `selection.set` is
 *
 * A passage — a file, a page, a byte range, and the words that were there —
 * goes into `kehikot.context`, and the context is the canvas's to compose.
 * There is no second argument to make and no first one to weaken: the server
 * holds no view, has no frames, and would have to push the composed context
 * back to the page over a channel invented for the purpose, whose entire cargo
 * would be contexts the page then re-posts.
 *
 * It differs from `selection.set` in one way that does NOT move it, and the
 * difference is worth writing down because it looks like it might: a passage is
 * never written down. It is not stored with the arrangement, so there is no
 * "the storing happens afterwards" half to the paragraph above. See the essay
 * on `passage` in `src/App.tsx` for why a remembered passage would be a claim
 * about a file that nothing on the canvas is in a position to renew.
 *
 * ## `events.emit` moved here, and the move is the interesting part
 *
 * It sat in the server's list for as long as the server's answer was a refusal,
 * and a refusal needs nothing: no frames, no windows, no canvas. Delivery needs
 * all three. An event goes out as a `postMessage` into an iframe, and every
 * iframe in this host exists on the canvas — the server has never held a window
 * handle and cannot be given one. A server that answered this would have to
 * push the result back to the page over a channel invented for the purpose,
 * whose entire cargo would be events the page then re-posts: the same delivery
 * with an extra hop and a second place to lose it.
 *
 * So the rule that puts a method on this list is not "it changes the screen".
 * It is "answering it requires something only the canvas has", and a live frame
 * is such a thing. `src/host/events.ts` is where the deciding lives.
 */
export const ANSWERED_BY_THE_VIEW = [
  'view.goto',
  'selection.set',
  'passage.set',
  /* A place in a change's code (protocol 2.13.0), held per kehikko and put in
     the context — the passage's reason, with the selection beside it to say
     whether it still stands. See `shared/location.ts`. */
  'location.set',
  /* A web address handed to the canvas (protocol 2.16.0): whether anything
     takes it depends on what is on the open kehikko, and the offer when
     nothing does is drawn for the person looking. See `shared/address.ts`. */
  'address.open',
  /* A container's own filters live in the canvas's placements, which only the
     page has. The server holds no opinion about what is narrowed. */
  'filters.set',
  /* A container saying what it shows goes into `context.containers`, which
     the canvas composes out of its own arrangement — the placements, who
     pointed, who picked — none of which the server holds live. The same rule
     as `passage.set`, one step further out. */
  'showing.set',
  /*
   * Asking the person which project — the canvas, because a person is here.
   *
   * The server holds the projects and would seem to be the half that answers.
   * It is not, and the reason is the same one that moved `events.emit`: the
   * rule is "answering it requires something only the canvas has", and what
   * this requires is A PERSON LOOKING AT A DIALOG. A server answering it would
   * have to open a window it does not have, or answer out of its own table
   * without anybody being asked — which is exactly the enumeration this method
   * is shaped to prevent. The projects still come from the server; the asking,
   * the waiting and the answer are the page's.
   */
  'projects.pick',
  'events.emit',
  /* Folding is the arrangement on a screen: the placements, whether a hand is
     on one of them, and the mark that says who folded. Only the page has
     those, and the person watching is the point. See `asked` in
     `host/folds.ts`. */
  'view.fold',
  /* Showing a container large over the canvas (protocol 2.58.0): the page's alone, never written,
     and it needs the person's press in the frame, which only this page sees. See `host/expand.ts`. */
  'view.expand',
  /* A module's own settings opened at one setting (protocol 2.90.0): the page's dialog, on the person's
     press in the frame, which only this page sees. Reads and writes nothing. */
  'settings.open',
  /* Another module's service, called from a page (protocol 2.116.0): only on the person's press in the
     frame, and then in this page's own dialog, so the page answers it (`host/serviceCalls.ts`). A module's
     SERVER asks for a conversation, through `/host/server-ask` (`server/agents/serviceCalls.ts`). */
  'services.call',
  /* A page shown in a window of its own (protocol 2.117.0): the person's press in the frame and this page's own
     question, so the page's. This host opens none yet: it always says so (`ALWAYS_REFUSED`), and a module finds it
     missing from its greeting's `answers` and does without. */
  'page.window',
  /* A web page drawn by the app itself in part of a module's frame (protocol 2.205.0): where the frame is on the canvas
     and whether it is moving are the page's. This host draws none yet: it always says so (`ALWAYS_REFUSED`), a module
     finds them missing from its greeting's `answersMore` and keeps its own way of showing pages. */
  'view.native.open',
  'view.native.place',
  'view.native.close',
  /* What a module's things are doing now. Held per project beside the seen
     set, marked on the pickers and containers and listed in one menu — all of
     which are the page's. See `shared/activity.ts`. */
  'activity.set',
  /* The person's own message (protocol 2.50.0): it needs a PERSON'S PRESS in
     the module's frame, which only this page can see (`pressFresh` in
     `host/gesture.ts`). The page relays it on its own route,
     `/host/messages/say`, which no other program reaches (`PAGE_ONLY`). See
     `host/ask.ts`. */
  'messages.say',
  /* The person's Inbox, shown by a module's page (protocol 2.79.0, `inbox:person`): read from the
     record this page holds and acted on through the page's own routes (`PAGE_ONLY`), only on the
     person's press in the frame, which only this page sees. Never a server method, and no MCP
     tool reaches any. See `host/inboxDoor.ts`. */
  'inbox.read',
  'inbox.log',
  'inbox.act',
  'inbox.answer',
  'inbox.say',
  'inbox.open',
  'inbox.use',
  /* Protocol 2.88.0: adopting a tracker item no epic names, the same way: the page's, on the person's press. */
  'inbox.adoption',
  'inbox.adopt',
  'inbox.adoptWith',
  'inbox.untrack',
  'inbox.undo',
  /* Protocol 2.114.0: the project's notice board, read, and the person's acts on it, the same way. */
  'inbox.notices',
  'inbox.noticeAct',
  'inbox.noticeWrite',
  'inbox.noticeReply',
  'inbox.noticeUse',
  /* Protocol 2.172.0: several refs moved to a space or no longer tracked, as one act with one Undo, the same way; one
     press backs one act (`SpentPresses` in `host/gesture.ts`). See `server/inbox/batches.ts`. */
  'inbox.adoptMany',
  'inbox.untrackMany',
  /* Protocol 2.132.0: the person's edit of the spaces' map, from a page on their press in the frame, which only this
     page sees; relayed on `/host/spaces/edit` (`PAGE_ONLY`). A module's SERVER edits a link for an agent's conversation
     through `/host/server-ask` (`SpaceMap.fromServer`). See `host/spaceEdits.ts`. */
  'spaces.link',
  'spaces.parent',
  /* Protocol 2.161.0: the person's cancel of a waiting start, the same way: on their press, relayed on `/host/spaces/edit`;
     never from a module's server (`server/answers/serverAsk.ts`). */
  'spaces.unqueue',
] as const

/** Methods the protocol names that neither half has claimed. Should be empty. */
export function unanswered(): string[] {
  const covered = new Set<string>([...ANSWERED_BY_THE_SERVER, ...ANSWERED_BY_THE_VIEW])
  return METHOD_NAMES.filter((name) => !covered.has(name))
}

/**
 * Fail now, with the names in it.
 *
 * Called at the top of the server's half, which serves the page built from this same file. Not in the page: it would
 * carry the server's whole list to every first load to learn what the server has just checked. A host that will not start is a bad
 * morning; a host that refuses correct calls with the wrong reason is a week of
 * somebody else's time spent looking in their own code for a fault that is
 * here.
 */
export function assertEveryMethodIsAnswered(): void {
  const missing = unanswered()
  if (missing.length) {
    throw new Error(
      `the protocol names methods this host does not answer: ${missing.join(', ')}. ` +
        'Add each to ANSWERED_BY_THE_SERVER or ANSWERED_BY_THE_VIEW in src/shared/division.ts, ' +
        'and give it a case in server/answers/answers.ts or src/host/ask.ts.',
    )
  }
}

/**
 * Methods the host speaks and always refuses, so they are not in the greeting's
 * `answers`: a module reading the list must not be told it can call a method
 * whose answer is a sentence saying nothing was done (`stage.report`: this host
 * has no store to file a stage report in).
 */
export const ALWAYS_REFUSED: ReadonlySet<string> = new Set<string>(['stage.report', 'page.window', 'view.native.open', 'view.native.place', 'view.native.close'])

/**
 * The methods this host will answer for a module that declared `uses` — the
 * greeting's `answers` (protocol 1.4.0): what the protocol speaks, all of which this host
 * keeps (`assertEveryMethodIsAnswered`, or the server would not have started), less what it always
 * refuses, held to the module's own `declares.uses` exactly as a call is
 * (`hold` in `grants.ts`). Names no module. At most `LIMITS.ANSWERS` and `LIMITS.ANSWERS_MORE`: the greeting
 * splits them (`splitAnswers`, protocol 2.118.0).
 */
export function answeredFor(uses: readonly string[]): string[] {
  return METHOD_NAMES.filter((method) => {
    if (ALWAYS_REFUSED.has(method)) return false
    return !hold(method, (capability) => uses.includes(capability)).held
  }).slice(0, LIMITS.ANSWERS + LIMITS.ANSWERS_MORE)
}
