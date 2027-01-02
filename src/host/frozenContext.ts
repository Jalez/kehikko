import { type ModuleContext } from 'kehikot-module-protocol'
import { sameChoice } from '../shared/filters.ts'

/**
 * A context as this host sends it: the protocol's, and `baseBranch`, the open
 * project's base branch (`server/git/baseBranch.ts`) — the branch agents start
 * their work from and updates are pulled from. Absent when the host cannot say
 * one. The protocol's `contextSchema` does not name it yet, so it is added
 * after the parse, and a module that parses the context with that schema does
 * not see it.
 */
export type WireContext = ModuleContext & { baseBranch?: string }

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

/** Whether the same framed module has kept the same project, layout and instance. */
export function sameFramePlace(held: ModuleContext | null, told: ModuleContext): held is ModuleContext {
  return held !== null && held.projectPath === told.projectPath &&
    held.kehikko?.key === told.kehikko?.key && held.instance?.key === told.instance?.key
}

const isInboxShow = (show: ModuleContext['show']) => show?.subject === 'agent-session' && show.at?.startsWith('inbox-')

export function withoutInboxShow(context: ModuleContext): ModuleContext {
  return isInboxShow(context.show) ? { ...context, show: null } : context
}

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
  const relit = held.theme !== told.theme || !sameAppearance(held, told) || held.agentRole !== told.agentRole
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
  const inboxShow = sameFramePlace(held, told) &&
    (isInboxShow(held.show) || isInboxShow(told.show)) && held.show?.at !== told.show?.at
  if (!inboxShow && !relit && !refiltered && !relocated && !remarked && !reread && !rewritten && !rebased && !rescoped && !moved) return null
  const { baseBranch: _held, ...frozen } = held
  return {
    ...(sameProject ? frozen : held),
    theme: told.theme,
    ...appearanceOf(told),
    agentRole: told.agentRole,
    filters: told.filters,
    ...(rescoped ? { scope: told.scope } : {}),
    ...(inboxShow ? { show: isInboxShow(told.show) ? told.show : null } : {}),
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
