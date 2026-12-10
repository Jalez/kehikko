import {
  contextSchema,
  KEHIKKO_KEY,
  partsFor,
  partsSchema,
  PROJECT_ID,
  passageSchema,
  locationStands,
  sharedLocationSchema,
  sharedAddressSchema,
  type CanvasContainer,
  type ContentChange,
  type ContextScope,
  type Disposition,
  type EpicPart,
  type ModuleContext,
  type Passage,
  type SharedAddress,
  type SharedLocation,
  type TrackerSignal,
  type Space,
  type ContextAgent,
} from 'kehikot-module-protocol'

import { sameChoice } from '../shared/filters.ts'
import type { Project } from '../shared/projects.ts'

/**
 * What the canvas is about, and why that is a harder question here than the
 * protocol expects.
 *
 * ## The problem
 *
 * `kehikot.context` exists to tell a framed module what the person is currently
 * looking at. That question has an obvious answer in a host that is a page with
 * one panel on it: the panel shows one epic, so the epic that is open is the
 * context, and when the reader switches epics every panel is told.
 *
 * A canvas has no open document. There are five modules side by side, all
 * visible at once, none of them "open" in the sense the other host meant. The
 * naive translation — "the module the person last clicked in" — is worse than
 * having no context at all: it would change the context of four other modules
 * every time somebody's cursor landed somewhere, and each of those four would
 * re-render, re-fetch, and lose whatever the person had half-typed in it. A
 * context that changes when you look at something is a context that punishes
 * looking.
 *
 * ## What this host does instead
 *
 * There is a SUBJECT: one project and one epic in it, set by the person, in the
 * host's own bar, and by nothing else. Every epic-scoped mode on the canvas is
 * told the same one.
 *
 * The two halves of it are not the same kind of fact, and the difference is
 * worth being precise about. The PROJECT is where everything is — a folder on
 * disk, the same for every container, and the thing modules take their root
 * from. The EPIC is one of the things inside it. So the project is picked first
 * and the epic is picked from the project's own list.
 *
 * ## The epic belongs to the project, not to the kehikko
 *
 * This essay used to say the epic was a property of the canvas, stored with
 * the layout, and that was wrong in a way a person found in a day: the kehikko
 * dropdown lists every kehikko of the project, each remembered its own epic,
 * and so switching LAYOUT switched what they were working ON. A kehikko is how
 * the containers are arranged — one for writing, one for review — and the
 * epic is the work; every kehikko works with every epic. So the epic is held
 * per project (`projects.epic`, and the top of the project's `kehikot.json`),
 * switching kehikko never changes it, and changing it never changes the
 * kehikko. The selection — refs picked out OF the epic — is held beside it and
 * cleared whenever it moves.
 *
 * ## And so do the parts of it that are picked out
 *
 * A large epic is divided into parts, and a person may point the workspace at
 * one or several — see `parts.ts`. The subject is then the epic, the parts
 * picked out of it, and the selection: three widths of one fact, all held per
 * project. The middle one is the easiest to put in the wrong place, because a
 * focus FEELS like a view and a kehikko is a view. It is not one. A kehikko
 * that remembered a focus would make the layout dropdown change what a person
 * is working on, which is the bug in the paragraph above, one level down.
 * Nothing picked is the whole epic, and that is where every epic starts.
 *
 * The move is to stop reading `context` as "the document you have open" and
 * start reading it as "what this workspace is about". Under that reading the
 * canvas is not an awkward fit for the message; it is the case that makes the
 * message make sense. Six modules arranged around one epic are six views of one
 * thing, and the arrangement is the person saying so. Six modules each on a
 * different epic would not be a workspace — it would be six windows that happen
 * to share a screen, and nothing about the layout would mean anything.
 *
 * So: **one context, every module, changed only when the person changes it.**
 * Switching kehikko is not changing it: the epic stays, and only the
 * arrangement around it moves. It survives a reload, kept with the project.
 *
 * ## The one thing that changes it besides the person
 *
 * `view.goto` naming an epic. A module that shows every epic on the machine and
 * offers "open that one" is asking the host to change the project's epic, and
 * the host is exactly the thing that can honour it. That is answered in the
 * browser rather than on the server — see `ask.ts` — because it acts on the
 * view and the view is here; the browser then writes it to the project.
 *
 * ## What this host cannot express, and it is a real want
 *
 * A person may genuinely want two containers on two different epics: last quarter's
 * beside this one, to compare. The canvas can do that — nothing stops the host
 * sending a different `kehikot.context` to a different frame, and it is two
 * lines. What is missing is on the other side. A module has no way to say "I am
 * pinned, stop re-pointing me", no way to ask which epic it is on beyond the
 * last one it was told, and no way to tell a person's pin from the canvas
 * having moved. Pinning would therefore be a host-only convention that modules
 * cannot see they are subject to, and a module written against it would behave
 * differently on this host in a way its author could not discover. So the host
 * does not do it, and the gap is reported rather than papered over.
 */

export interface Subject {
  epic: string | null
  /**
   * The space the person stands in, with names (protocol 2.89.0), for `context.space`. Its first step
   * is `epic`; a space naming another epic is not sent. Absent or null: none, which an older caller
   * that knows only epics passes.
   */
  space?: Space | null
  /**
   * `'project'` when the person chose "All epics": every epic of the project at
   * once, which goes out as `context.scope: 'project'` with `epic` null and no
   * parts (protocol 2.9.0). Absent, or `'epic'`, is one epic or none. NOT the
   * same as no epic: a module that can show a whole project shows all of it,
   * and one that cannot is covered by the host (`shared/scope.ts`).
   */
  scope?: ContextScope
  /**
   * The project that is open, whole, or null when there is none.
   *
   * The project OBJECT rather than its id, because both of its fields go out on
   * the wire and they must go out together. A subject holding an id would make
   * `toWireContext` look one up, which means it could fail to, which means a
   * context could go out naming a project and not saying where it is — the
   * exact disagreement `projectPath`'s own comment in the protocol says a host
   * should make impossible by composing both in one place. This is that place.
   */
  project: Project | null
}

export const NO_SUBJECT: Subject = { epic: null, project: null }

/**
 * A context as this host sends it: the protocol's, and `baseBranch`, the open
 * project's base branch (`server/git/baseBranch.ts`) — the branch agents start
 * their work from and updates are pulled from. Absent when the host cannot say
 * one. The protocol's `contextSchema` does not name it yet, so it is added
 * after the parse, and a module that parses the context with that schema does
 * not see it.
 */
export type WireContext = ModuleContext & { baseBranch?: string }

function withBaseBranch(context: ModuleContext, project: Project | null): WireContext {
  const branch = project?.baseBranch
  /* Protocol 2.136.0: how the project's `.kehikot/` is laid out, said only once it mirrors the tree. */
  const stored = project?.storage === 'tree' ? { ...context, storage: 'tree' as const } : context
  return typeof branch === 'string' && branch ? { ...stored, baseBranch: branch } : stored
}

/** A project's id as the wire takes it (`PROJECT_ID`), or null: none yet, or one the protocol would refuse. */
function idOf(project: Project | null): string | null {
  const id = project?.uid
  return typeof id === 'string' && PROJECT_ID.test(id) ? id : null
}

/**
 * A kehikko as the wire spells it: `{ id, name }`, and `key` when there is one
 * the protocol will read.
 *
 * The one place the key is decided, for the context and for events alike.
 * `id` is a row number — the next integer this machine's database had free,
 * and a different one after the project is removed and added again — so it is
 * good for telling near from far inside one running page and for nothing a
 * module keeps. `key` is what the project's own `kehikot.json` calls the
 * kehikko, and is what a module files things under.
 *
 * A key that does not match `KEHIKKO_KEY` is left off, and nothing else is
 * touched: the protocol's schema would refuse the whole context over it, and
 * a module told no key is exactly where every module was before 1.1.0. The
 * property is ABSENT then, not `undefined` — the protocol's own reading of a
 * kehikko without one.
 */
export function kehikkoOnWire(
  kehikko: { id: number; name: string; key?: string } | null,
): { id: number; name: string; key?: string } | null {
  if (kehikko === null) return null
  const { id, name, key } = kehikko
  return typeof key === 'string' && KEHIKKO_KEY.test(key) ? { id, name, key } : { id, name }
}

/** What `toWireContext` puts beside the subject and the theme. Each is optional, and an absent one is the empty or null the wire takes for "none". */
export interface WireExtras {
  /**
   * What has been picked out, as refs.
   *
   * Beside the subject rather than a third field on `Subject`, because it is
   * not one. A subject is what the canvas is ABOUT and survives being looked
   * away from; a selection is what somebody currently has their finger on. They
   * change on different gestures and at different rates, and the canvas clears
   * the second whenever the first moves.
   */
  selection?: readonly string[]
  /**
   * Which canvas this is, or null when there is not one open yet.
   *
   * The host has to fill this in and no module can work it out for itself: a
   * module's page is loaded ONCE and shown on whichever canvas asks for it — see
   * `Frames.tsx` on why the iframes outlive the containers — so a module genuinely
   * cannot tell where it is standing. It only starts to matter now that
   * something else on the wire says where IT came from: a `kehikot.event`
   * carries the kehikko it happened on, this says the one being looked at, and
   * near-or-far becomes a comparison the module makes rather than a rule the
   * host imposes.
   *
   * Nullable rather than absent, and the null is honest rather than tidy. A
   * module handed null cannot sort near from far, and the protocol says that is
   * a smaller loss than being handed a wrong answer — so the right thing for a
   * module to do with it is to say the filter cannot be honest, not to draw an
   * empty list.
   *
   * Note what this is NOT: a per-frame fact. Every frame on this canvas is told
   * the same one, because the canvas is one place and they are all standing in
   * it. Nor does it decide the subject: every kehikko in a project is told the
   * project's one epic.
   *
   * `key` is the kehikko's name for anything a module WRITES DOWN: `id` is a
   * row number in this machine's database and changes when the project is
   * removed and added again, and `key` is what the project's own
   * `kehikot.json` calls it. Sent only when it is spelled as the protocol
   * spells one (`KEHIKKO_KEY`): a key that is not would fail the whole
   * context, and a module without one is exactly where it was before 1.1.0.
   */
  kehikko?: { id: number; name: string; key?: string } | null
  /**
   * Where somebody is pointing inside a document, or null.
   *
   * Beside the subject rather than a third field on `Subject`, and for a sharper
   * version of the reason the selection is one. A subject is what the canvas is
   * ABOUT; a selection is what somebody has their finger on; a passage is where
   * inside a document that finger is. Each is narrower than the one before it
   * and each changes on a different gesture — the subject when a person picks
   * from the bar, the selection when they click a ref, the passage when they
   * drag over a paragraph — and folding the fastest of the three into the
   * slowest would make every highlight look like a change of subject.
   *
   * Passed through unchanged, deliberately. The host did not open the file and
   * cannot say the path exists, that the offsets are inside it, or that the
   * quote is what is there now. See `point` on `CanvasControls` in `ask.ts`.
   */
  passage?: Passage | null
  /**
   * Every container on this kehikko, whether it is picked out, and what it is
   * showing — composed by `containersOf` in `host/showing.ts` out of the
   * arrangement, who pointed, who picked, and what each module said.
   *
   * Beside the subject rather than a field on `Subject`, and the reason is the
   * one the other three give sharpened once more: this changes on a tick in a
   * header, on a scroll in a paper, on a module saying something — every one
   * of them faster than the subject and none of them a change of subject. It
   * is the host's own list of its own arrangement, so unlike the passage it is
   * not passed through on trust: the placements are the host's, the flag is
   * the host's, and only what each module says it shows is that module's word.
   */
  containers?: readonly CanvasContainer[]
  /**
   * The open project's dispositions: people's marks on why refs closed. Per
   * project rather than per canvas — a verdict on a ref is about the work — and
   * only the marks; what a tracker implies is derived on each module's side.
   * See `server/projects/dispositions.ts`.
   */
  dispositions?: readonly Disposition[]
  /**
   * The open project's tracker signal: when its shared reading last changed,
   * and whether a read is running. Per project, like the marks. The rows stay
   * behind `tracker.get`; see `server/trackers/reading.ts`.
   */
  tracker?: TrackerSignal
  /**
   * What has changed in the material kept for the open project's epics: the
   * last change per source and epic, as the server last said it. Per project,
   * like the tracker signal, and like it only the signal — a module re-reads
   * the material itself. See `server/projects/content.ts`.
   */
  content?: readonly ContentChange[]
  /**
   * The parts of the open epic, each saying whether it is picked out —
   * composed by `partsOnWire` in `shared/parts.ts` out of the epic's own file
   * and the project's stored focus.
   *
   * Part of what the canvas is ABOUT, like the epic: it changes when a person
   * picks in the bar and at no other time. It is beside the subject rather than a
   * field on `Subject` only because of where it comes from — the list is read
   * off the project's epics, which the page holds separately. It goes through
   * `contextSchema` with everything else; see `divided` below for what happens
   * to a list that will not parse.
   *
   * No kehikko is consulted for it, here or anywhere: see `Subject` in
   * `server/projects/canvases.ts`.
   */
  parts?: readonly EpicPart[]
  /**
   * Where in a change's code somebody is pointing on this kehikko, or null
   * (protocol 2.13.0); see `shared/location.ts`. Checked on its own for the
   * passage's reason, and sent only while its change is in the selection this
   * context carries — so the fallback below, which drops the selection, drops
   * it too.
   */
  location?: SharedLocation | null
  /**
   * The last web address handed to this kehikko to be shown, or null (protocol
   * 2.16.0); see `shared/address.ts`. Checked on its own for the passage's
   * reason. It survives the fallback below: it is about the kehikko, not the epic.
   */
  address?: SharedAddress | null
  /**
   * 2.166.0. The newest address per sender and slot on this kehikko (`context.addresses`), newest first: one pane
   * each in a module that shows pages. Each checked on its own; one that will not parse is left out. Survives the
   * fallback with the kehikko, as `address` does.
   */
  addresses?: readonly SharedAddress[]
  /**
   * 2.166.0. The branch the open space works on (`context.space.branch`): its worktree's branch, or null for none.
   * Goes with the space, so not where no space is said.
   */
  spaceBranch?: string | null
  /**
   * The kehikko's agent (protocol 2.148.0, `agentOnWire` in `shared/kehikkoSettings.ts`), or null for
   * none. Left out when not given. Part of the kehikko, not of the subject: the same at Root and at every
   * depth, and it survives a bad epic slug like the kehikko does. Its schema catches what does not
   * parse, so it can never cost the context anything else.
   */
  agent?: ContextAgent | null
}

/**
 * The space a context says the person stands in: none on "All epics", nor for a space that is not in the
 * open epic. One rule, for the context and for the instance a page's modules are (protocol 2.133.0).
 */
export function spaceOnWire(subject: Pick<Subject, 'epic' | 'scope' | 'space'>): Space | null {
  return subject.scope !== 'project' && subject.space && subject.space.path[0]?.id === subject.epic ? subject.space : null
}

/**
 * The subject, as the wire spells it.
 *
 * Built in one place and validated with the protocol's own schema before it
 * goes out, so that a rename in the package fails here — loudly, in one
 * function — rather than as a module quietly never hearing which epic it is on.
 * The host is not obliged to use `contextSchema` (it is a convenience, and the
 * host stays responsible for having run it); using it is how the host finds out
 * it has drifted.
 */
export function toWireContext(subject: Subject, theme: 'light' | 'dark', extras: WireExtras = {}): WireContext {
  const {
    selection = [],
    kehikko = null,
    passage = null,
    containers = [],
    dispositions = [],
    tracker = { at: null, refreshing: false },
    content = [],
    parts = [],
    location = null,
    address = null,
    addresses = [],
    spaceBranch = null,
  } = extras
  const agent = extras.agent === undefined ? {} : { agent: extras.agent }
  /**
   * The passage, checked on its own before anything else is composed.
   *
   * The fallbacks below exist for ONE bad field — an epic slug the schema will
   * not take — and they work by rebuilding the context without it. A second
   * field that can fail breaks that: a passage past `LIMITS.QUOTE` would make
   * the first parse fail, then make the fallback fail for the same reason, and
   * the last resort would blank the project as well. One module sending a
   * chapter as a quote would cost every container on the canvas the folder it works
   * in, and nothing anywhere would say why.
   *
   * So each doubtful thing is failed separately, close to itself. A passage
   * that will not parse becomes no passage — which is a state every consumer
   * already handles, and the true one: nothing the host can vouch for is being
   * pointed at.
   */
  const pointing = passage === null || passageSchema.safeParse(passage).success ? passage : null

  /* The code location, failed separately for the passage's reason, and only
     while its change is picked out. */
  const placed =
    location !== null && locationStands(location, selection) && sharedLocationSchema.safeParse(location).success ? location : null

  /* The address, failed separately for the passage's reason. */
  const handed = address !== null && sharedAddressSchema.safeParse(address).success ? address : null
  /* The panes (2.166.0), each failed separately for the same reason. */
  const panes = addresses.filter((one) => sharedAddressSchema.safeParse(one).success)
  /* The space, with the branch it works on when it has one (2.166.0). */
  const standing = spaceOnWire(subject)
  const space = standing && spaceBranch ? { ...standing, branch: spaceBranch } : standing

  /* The parts, failed separately for the passage's reason. A list that will
     not parse becomes no parts — nothing narrowed, the state every module
     already handles — rather than a context that fell through to the fallback
     below and lost its epic over a heading. */
  const divided = partsSchema.safeParse(parts).success ? parts : []

  /* The kehikko's key, failed separately for the passage's reason: one that is
     not spelled as a key is left out, and the context keeps everything else. */
  const wire = kehikkoOnWire(kehikko)

  /* The home folder a fresh host opened by itself is not a project anybody
     picked, and the host writes nothing under it. A module writes its own
     data under the project it is told of, so it is told of none: it sees what
     it sees with no project open, and writes nowhere. */
  const told = subject.project?.home
    ? { name: null, path: null, project: null }
    : { name: subject.project?.name, path: subject.project?.path, project: subject.project }

  /* "All epics" names no one epic and so divides nothing, whatever was handed in. */
  const whole = subject.scope === 'project'
  const parsed = contextSchema.safeParse({
    epic: whole ? null : subject.epic,
    /* Said always, `'epic'` included: a module reading it needs no default. */
    scope: whole ? 'project' : 'epic',
    /* Name and path, filled in from one project in one expression. Two nullable
       fields on the wire that can disagree — see `projectPath` in the
       protocol's `wire.ts` — and the way a host stops them disagreeing is to
       have exactly one place that writes them. */
    project: told.name ?? null,
    projectPath: told.path ?? null,
    /* Its permanent id (2.1.0), from the same object for the same reason:
       what a module keys machine-level state by, so a renamed folder is not
       a stranger. Null when the host has none for it yet. */
    projectId: idOf(told.project),
    theme,
    selection,
    kehikko: wire,
    passage: pointing,
    location: placed,
    address: handed,
    addresses: panes,
    containers,
    dispositions,
    tracker,
    content,
    parts: whole ? [] : divided,
    space,
    ...agent,
  })
  if (parsed.success) return withBaseBranch(parsed.data, told.project)

  /* An epic slug the schema will not take.
   *
   * It used to be a slug the person had TYPED — the bar had a free-text field —
   * and it is not any more: the epic is picked from a list the host read off
   * the project's own disk. That does not retire this branch, it changes what
   * it guards. Two things still reach here:
   *
   *   - A slug persisted from before the picker existed, or from a
   *     hand-edited `kehikot.json` or row, which no list ever vetted.
   *   - A project whose remembered epic is no longer among its epics. The file
   *     was renamed or deleted under the host, and the stored slug is now a
   *     name for nothing.
   *
   * The context still goes out — a module that is told nothing shows the last
   * epic it heard about forever, which is a page quietly describing the wrong
   * work — and it goes out empty, which is a state a module is required to be
   * able to move into. The selection goes with it: it was picked out of an epic
   * that this context no longer names, so keeping it would point every module
   * at something in a place they are no longer looking.
   *
   * The PROJECT survives, for the reason the kehikko does. Where the canvas is
   * standing has nothing to do with whether an epic slug parses, and blanking
   * it would turn one bad slug into every module losing the folder it works in.
   */
  /* The kehikko survives the fallback, and the selection does not. They fail
     for different reasons: a selection is refs picked out of an epic this
     context no longer names, so keeping it would point every module at
     something that is not in front of them. Where the canvas IS has nothing to
     do with what the person typed into the epic box, and blanking it would turn
     a bad slug into every module losing its ability to tell near from far. */
  /* The passage survives the fallback, and it is the third answer in a row
     where the reason is "what did this actually depend on".
     A selection is refs picked out of an epic this context no longer names, so
     it goes. A passage names a FILE and a byte range in it. A person reading
     chapter three of a paper is still reading chapter three when the epic slug
     stored against this project turns out not to parse, and dropping it would
     make one bad row in a table close somebody's document. */
  const bare = contextSchema.safeParse({
    epic: null,
    /* "All epics" has no slug to fail, so this branch is one epic's: none. */
    scope: 'epic',
    project: told.name ?? null,
    projectPath: told.path ?? null,
    projectId: idOf(told.project),
    theme,
    selection: [],
    kehikko: wire,
    passage: pointing,
    /* The address survives with the kehikko it was handed to, and its panes with it. */
    address: handed,
    addresses: panes,
    /* The containers survive with the kehikko, for the kehikko's reason: they
       are the arrangement, and the arrangement has nothing to do with whether
       an epic slug parses. The selection inside a setter's row goes with the
       selection itself — `containersOf` was handed the same refs this context
       is dropping — so a consumer is not told twice about refs it is being told
       to forget. */
    containers: containers.map((c) => ({ ...c, showing: { ...c.showing, refs: [] } })),
    /* The marks survive with the project they belong to: a bad epic slug says
       nothing about whether somebody called #2274 a duplicate. */
    dispositions,
    tracker,
    content,
    /* The agent survives with the kehikko it is the agent of. */
    ...agent,
  })
  /* The parts go with the epic they are parts of, for the selection's reason:
     this context names no epic, so there is nothing for them to divide. The
     schema's own default says so: `[]`. */
  if (bare.success) return withBaseBranch(bare.data, told.project)
  /* Belt and braces: this function must not throw. It is called during render,
     and a host that white-screens because somebody named a canvas something the
     schema dislikes would be a host taking every module down with it. */
  return contextSchema.parse({
    epic: null,
    project: null,
    projectPath: null,
    theme,
    selection: [],
    kehikko: null,
    /* Not here, and it cannot be needed: a passage that would not parse was
       already turned into null at the top of this function. This branch must
       not throw — it is called during render — so it names only fields that
       cannot fail. The containers are not here either, for the same reason:
       they are built out of module ids and modules' own claims, and one of
       those refusing is not something this branch may find out about. */
  })
}

/**
 * What a frame on a kehikko that is NOT open may still be told.
 *
 * A module's page is loaded once and kept, hidden, while the person is on
 * another kehikko (`Frames.tsx`), so that switching back shows it at once.
 * The context the canvas builds is the OPEN kehikko's — its id and key, its
 * containers, the prompt and filters of ITS container for this module — and a
 * hidden page told that would believe it had moved to a kehikko it is not on.
 * An agent session there would record the wrong place. So a frame that is away
 * keeps what it was last told on its own kehikko, and is sent nothing more
 * until it is on the open kehikko again, when the whole current context goes.
 *
 * The one exception is the theme (and the container's background with it), for
 * the reason a pin lets it through (`whileFrozen`): it is how the page is drawn, not where it is, and a page
 * that came back in the old theme would flash. Null means send nothing.
 */
export function whileAway(held: ModuleContext | null, told: ModuleContext): ModuleContext | null {
  if (!held || (held.theme === told.theme && sameAppearance(held, told))) return null
  return { ...held, theme: told.theme, ...appearanceOf(told) }
}

/* The container's background (protocol 2.82.0) goes where the theme goes: how the page is drawn, not what it is about. */
const sameAppearance = (held: { appearance?: unknown }, told: { appearance?: unknown }) =>
  JSON.stringify(held.appearance ?? null) === JSON.stringify(told.appearance ?? null)
const appearanceOf = (told: ModuleContext | WireContext) => (told.appearance ? { appearance: told.appearance } : {})

/**
 * What a PINNED container should be sent, if anything.
 *
 * A pin freezes the subject — the epic, the project, the passage, the
 * selection, what this container is about. It was implemented as freezing the
 * whole context, which also froze the one field in there that is not about
 * anything: `theme`.
 *
 * That was reported as two modules "not having light mode". Somebody switched
 * the host from dark to light and the pinned containers stayed dark, for as
 * long as they stayed pinned — which is indefinitely, since a pin is what you
 * press on the containers you want held still. Nothing errored, and the two
 * modules involved were simply the two that happened to be pinned, so it read
 * as a fault in them. Both were checked first; both apply the theme correctly
 * and had never been told it changed.
 *
 * The theme is not a fact about this canvas. It is how the page is drawn, and a
 * pinned container is on the same screen as everything else. A person who makes
 * the room light and is left with one dark rectangle in it has not been shown a
 * frozen subject.
 *
 * ## And the filter, which is not part of what was pinned either
 *
 * The same test, run on a second field, and it comes out the same way. A pin
 * freezes what a container is ABOUT. A filter is not about anything — it is how
 * this one container is being looked at, and the person setting it is pressing
 * a control on that container's own header, at that moment, while looking
 * straight at it.
 *
 * A pinned container that swallowed the press would be worse than the frozen
 * theme was, because a theme at least changed for a reason somewhere else on
 * screen. Here the person presses a thing, the menu closes, and nothing
 * happens — with no error, and with the control still reading as if the press
 * landed, since the host stores the choice whether or not the module was told.
 * The two halves would then quietly disagree: the header says "narrowed" and
 * the module is showing everything.
 *
 * So: the container's OWN last context with the current theme and the current
 * filter substituted, and `null` when there is nothing to say. Never the live
 * context — every field the pin froze must stay frozen.
 */
export function whileFrozen(
  held: WireContext | null,
  told: WireContext,
): WireContext | null {
  /* Nothing has gone out yet, so there is no frozen subject to preserve and
     nothing this could be substituted into. */
  if (!held) return null
  /* Silence is the default while pinned. This is asked on every context the
     canvas produces, and answering with the held context each time would be the
     host repeating itself — the identical-broadcast problem `told` is memoised
     to avoid. */
  const relit = held.theme !== told.theme || !sameAppearance(held, told)
  /* Compared by content. The canvas rebuilds this record on every render out of
     a stored choice and a live offer, so identity says nothing about whether
     anybody pressed anything. */
  const refiltered = !sameChoice(held.filters, told.filters)
  /* Dispositions pass a pin when the pinned container is still in the
     project they are about. A mark is a verdict on the WORK, not on what this
     container is looking at, so a pinned module that went on counting a
     won't-do step as delivered would be the frozen theme again. A container
     pinned on another project is not told this one's marks. */
  const sameProject = held.projectId && told.projectId ? held.projectId === told.projectId : held.projectPath === told.projectPath
  /* A project is its id: after a rename or a move the host relinks it, and the
     canvas's context names the new folder under the same id. A pinned
     container is still in that project, so it is told where the project is now
     — a container held on the old path would go on reading a folder that is
     gone, and (compared by path) would stop hearing the marks, the tracker and
     the content too. The pin holds WHICH project; never where it was. */
  const relocated = sameProject && (held.projectPath !== told.projectPath || held.project !== told.project)
  const remarked = sameProject && JSON.stringify(held.dispositions) !== JSON.stringify(told.dispositions)
  /* The tracker signal passes a pin for the marks' reason: a reading is about
     the work, and a pinned module still showing yesterday's states after a
     person pressed "Refresh all" would be the frozen theme again. */
  const reread = sameProject && JSON.stringify(held.tracker) !== JSON.stringify(told.tracker)
  /* And so does what changed in the material, for the same reason once more:
     a container pinned on an epic still shows that epic's steps, and one that
     went on showing them as they were before an agent added a ref would be
     frozen in the one way a pin does not mean. The pin holds WHICH epic; it
     never held that the epic stopped changing. */
  const rewritten = sameProject && JSON.stringify(held.content) !== JSON.stringify(told.content)
  /* The base branch is the project's, like the marks: a pinned container is
     still in that project, and is told the branch its work starts from now. */
  const rebased = sameProject && held.baseBranch !== told.baseBranch
  /* The parts picked out of the epic do NOT pass a pin, and are not listed
     here on purpose. They are what the container is about — the epic, one
     step narrower — and a container pinned on "the posting seam" that widened
     when somebody cleared the bar would not have been held at all. `...held`
     below keeps the parts it was pinned with. */
  /* The container's scope passes a pin for the filter's reason (protocol
     2.29.0): the person picked it for THIS container, in its own settings, while
     looking at it. A pinned container's scope is never moved by the canvas going
     to "All epics" (`scopeToTell`), so a change here is always that pick. */
  const rescoped = (held.scope ?? 'epic') !== (told.scope ?? 'epic')
  /* Another kehikko passes a pin (protocol 2.51.0): the one page is now a
     different container, and is told which, with that container's kept view.
     What the pinned container is about stays as it was held. */
  const moved = (held.kehikko?.id ?? null) !== (told.kehikko?.id ?? null)
  if (!relit && !refiltered && !relocated && !remarked && !reread && !rewritten && !rebased && !rescoped && !moved) return null
  const { baseBranch: _held, ...frozen } = held
  return {
    ...(sameProject ? frozen : held),
    theme: told.theme,
    ...appearanceOf(told),
    filters: told.filters,
    ...(rescoped ? { scope: told.scope } : {}),
    ...(moved ? { kehikko: told.kehikko, kept: told.kept } : {}),
    ...(sameProject
      ? {
          project: told.project,
          projectPath: told.projectPath,
          dispositions: told.dispositions,
          tracker: told.tracker,
          content: told.content,
          ...(told.baseBranch ? { baseBranch: told.baseBranch } : {}),
        }
      : {}),
  }
}

/**
 * One context, as ONE module can read it.
 *
 * The context is composed once for the canvas, and since protocol 1.2.0 it
 * may list up to `LIMITS.PARTS` (128) parts. A module built with a package
 * from before that parses it with a schema that stops at 32, and a context
 * that fails to parse is not a context with fewer parts: it is no context at
 * all — the module is never told the epic, the project or the theme. So what
 * is sent is cut per module by the package version in its own manifest
 * (`build.protocol`), with the protocol's `partsFor`: every picked part kept,
 * the rest in the epic's order, up to what that build takes. A module with no
 * build stamp is treated as an old one.
 *
 * The same object back when nothing is cut, so a frame's memo does not see a
 * new context where there is none.
 */
export function readableBy(context: ModuleContext, builtWith: string | null | undefined): ModuleContext {
  const parts = partsFor(context.parts, builtWith)
  return parts.length === context.parts.length ? context : { ...context, parts }
}
