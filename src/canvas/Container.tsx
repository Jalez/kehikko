import { helpFor } from '@/host/moduleHelp.ts'
import { introFor } from '@/host/moduleIntro.ts'

import { holdsShells } from '@/shared/autoUpdates.ts'
import { reloadable } from '@/shared/frameReload.ts'
import { restartable } from '@/host/restartModule.ts'
import { NO_HEADER, type Pressed } from '@/shared/header.ts'
import { revealModeOf } from 'kehikot-module-protocol'
import { NO_FOOTER, footerRowDrawn } from '@/shared/footer.ts'
import { fixedFooter } from '@/host/footerStore.ts'
import { focusHandlers, revealHandlers, useRevealed } from '@/host/reveal.ts'
import { standingRows, useStandingPress } from './Standing.tsx'
import { standingOf } from '@/host/coverFit.ts'
import { frameEntriesOf, helpEntriesOf, type FrameParts } from './HeaderMenus.tsx'
import { controlsOf, type ControlParts } from './HeaderControls.tsx'
import { useFeedback } from './Feedback.tsx'
import { FOLD_IN_MENU_BELOW, layoutOf, modeFor, pinsFor, roomFor, signalFormFor } from '@/host/headerOffer.ts'
import { foldAct } from './FoldControl.tsx'
import { noticeOf } from '@/host/standing.ts'
import { foldDrawn, rowsHide, type ShowRows } from '@/shared/rows.ts'
import { useState, useSyncExternalStore } from 'react'
import { releaseShown } from '@/shared/source.ts'
import { versionLabel } from '@/host/versions.ts'
import { drawsOwnTile } from '@/host/tile.ts'
import { headerContent } from '@/host/containerView.ts'
import { ContainerBody } from './ContainerBody.tsx'
import type { ContainerProps } from './containerProps.ts'
import { ContainerHeader } from './ContainerHeader.tsx'
import { SessionMove } from './SessionMove.tsx'
import { useContainerResize } from './useContainerResize.ts'

/**
 * One thing on the canvas — or rather, the frame around one thing.
 *
 * A hairline border, a header thin enough to be a grip rather than a title bar,
 * and then a body that is either empty or filled with the sentence explaining
 * why there is nothing in it. The header is the drag handle and the body is
 * not: a container whose body dragged would be a container a person cannot click inside,
 * and clicking inside is the entire point of the thing.
 *
 * ## The module's page is not in here
 *
 * The body is hollow, and its only job is to be somewhere the canvas can
 * measure. The page itself is positioned over it from a layer that outlives
 * every container — see the essay in `Frames.tsx` for why a module's document has to
 * be created once and never moved, and why switching canvases would otherwise
 * reload everything on both of them.
 *
 * That split is why this component takes no context, no controls and no
 * watcher any more. It draws a box and a sentence. Everything that talks to a
 * module happens somewhere else.
 *
 * ## Why a notice can sit over a page that is still loading
 *
 * When a module's manifest answered but its page has not spoken yet, the container
 * shows a panel and the page keeps loading behind it. Unmounting would destroy
 * a document that is, as far as anyone knows, still on its way, and would make
 * "did not answer in four seconds" a death sentence rather than an observation.
 * A module that answers late simply clears the panel and appears, which is what
 * a person expects of something that was merely slow.
 */
export function Container({
  presence,
  showing,
  loading = null,
  coverDetail,
  fault,
  body,
  grow,
  onGrow,
  pinned,
  onPin,
  collapsed,
  onCollapse,
  tiled = false,
  onTile = () => {},
  collapseMakes = 'fold',
  foldRows = 1,
  rowsMode,
  foldedBy = null,
  arrangedBy = null,
  header = NO_HEADER,
  onPress = unpressable,
  footer = NO_FOOTER,
  footerSource,
  onFooterPress = unpressable,
  reveals = null,
  onKeyboard,
  surface,
  pressNote = null,
  restart,
  onRestart,
  restartBlocked,
  onReload,
  reloaded = null,
  onReloadSeen = () => {},
  filters,
  chosen,
  onChoose,
  onEverything,
  clear,
  onClear,
  refresh,
  refreshEvery,
  onRefresh,
  onRefreshEvery,
  selected,
  onSelect,
  onPrompts,
  onTools,
  onSkills,
  onHelp,
  onIntro,
  onNotes,
  onSettings,
  onStarted,
  onRemove,
  scope = null,
  kehikko,
  space,
  oneEpic = false,
  canvas = null,
  version = null,
  current = null,
  onVersion = () => {},
  activity = null,
  onActivitySeen,
  onWaitingQuestion,
  inboxUse,
  messagesUse,
  moveSessions,
  primary,
  expand,
  find = null,
  beneath,
}: ContainerProps) {
  const name = presence.name ?? presence.id
  /* How much of the header's left side there is room for (`host/headerFit.ts`), kept as the
     container is resized: `useContainerResize`. */
  const { grip, width, fit } = useContainerResize(headerContent(name, version, current, presence))
  const shownVersion = versionLabel(version ?? null, current ?? releaseShown(presence.source) ?? presence.module?.version ?? null)
  /* The name is cut with an ellipsis when it must be, so its whole is in its title, with the
     version once that has no room of its own. */
  const nameTitle = fit.version ? name : `${name} · ${shownVersion}`
  /* Every module has the gear: its window holds its declared settings, when it has any, and always
     its Providers & Consumers (`ModuleSettingsDialog`). */
  const hasSettings = onSettings !== undefined
  const notice = showing.kind === 'notice' ? noticeOf(showing, presence) : null
  /* The cover or notice in every size's words (`host/coverFit.ts`): the body draws it for its own
     box, and folded, the header carries its word and the Container menu its press. */
  const standing = showing.kind === 'page' ? null : standingOf(showing, notice, presence.at, coverDetail, name)
  /* "Restart module", on every container: pressable only for a module this host may restart. */
  const can = restartBlocked ? { ok: false as const, why: restartBlocked } : restartable(presence)
  const pressing = useStandingPress(standing?.action ?? null, presence.id, onStarted, can.ok ? onRestart : undefined)
  /* What the module declared, as it declared it: the host's own rows are the Container menu's. */
  const items = header
  /* The width the rest of the header is drawn at: less the room a module's signal takes (`roomFor`). Only while its page is showing, as its items are. */
  const room = roomFor(width, showing.kind === 'page' ? items : [])
  /* For the dot and the header's controls, which are the page's and are
     offered only while the page is what is showing. */
  const mode: ShowRows = rowsMode ?? (reveals ? 'hover' : 'always')
  const revealed = useRevealed(reveals, presence.id, mode)
  /* Whether the module's footer can be drawn at all, and then how the fold is drawn: two rows only
     when that was chosen and there is a footer to draw (`shared/rows.ts`). */
  const source = footerSource ?? fixedFooter(footer)
  const declaredFooter = useSyncExternalStore(source.subscribe, () => source.get().length > 0)
  const footerDrawn = footerRowDrawn(declaredFooter, showing.kind === 'page' && !oneEpic, false)
  const fold = foldDrawn(collapsed, foldRows, footerDrawn)
  /* A tile says its footer's readouts in its square, and draws no footer row. */
  const footed = !tiled && footerRowDrawn(declaredFooter, showing.kind === 'page' && !oneEpic, fold)
  /* A tile shows the module's own tile where its page draws one, else the host's (`host/tile.ts`). */
  const ownTile = tiled && showing.kind === 'page' && !oneEpic && drawsOwnTile(presence.module)
  const role = primary?.crowned ? 'primary' : primary?.secondary ? 'secondary' : primary?.tertiary ? 'tertiary' : undefined
  const inTile = tiled && !ownTile && !collapsed && !standing
  /* Everything the header offers, as one list, and where each entry goes at this width
     (`host/headerOffer.ts`): the module's menus, the gear and the Container rows all come from it, so
     the same things are reachable at every width and folded, and each in one place. */
  const feedback = useFeedback(presence.id)
  const [moving, setMoving] = useState(false)
  /* The module's own row controls: buttons while there is room, rows of the "⋯" under 220 px. */
  const controlParts: ControlParts = {
    name,
    filter: { groups: filters, chosen, onChoose, onEverything },
    clear: { label: clear, onClear },
    refresh: { state: refresh, every: refreshEvery, onRefresh, onEvery: onRefreshEvery },
  }
  const frameParts: FrameParts = {
    module: presence.id,
    name,
    feedback,
    onSettings: hasSettings ? onSettings : undefined,
    scope,
    agent: presence.agent,
    onTools,
    skills: presence.module?.declares.skills,
    onSkills,
    /* Help is never missing: a module that wrote no how-to gets "About <name>…" in the same place.
       Introduction is left out instead when there is none — a generic one would say only what About
       says — and the menu's order stays the same either way (`HELP_ENTRIES`). */
    onHelp,
    helpWritten: helpFor(presence.module) !== null,
    onIntro: onIntro && introFor(presence.module) ? onIntro : undefined,
    onNotes,
    prompted: presence.module?.declares.prompt === true,
    onPrompts,
    inbox: inboxUse,
    messages: messagesUse,
    move: moveSessions ? { onMove: () => setMoving(true) } : undefined,
    primary: primary && { ...primary, inTile },
    expand: expand && showing.kind === 'page' && !collapsed && !oneEpic ? expand : undefined,
    fold:
      room !== null && room < FOLD_IN_MENU_BELOW
        ? { ...foldAct({ collapsed, tiled, makes: collapseMakes, foldedBy, rows: foldRows === 2 && footerDrawn ? 2 : 1, onCollapse, onTile }), shut: collapsed || tiled }
        : undefined,
    standing: collapsed && standing ? standingRows(standing, pressing, () => onCollapse(false)) : undefined,
    controls: controlParts,
    reload: {
      can: reloadable({ pinned: version !== null, framed: presence.module !== undefined && presence.condition === 'ready' }),
      ends: holdsShells({ id: presence.id, holds: presence.module?.holds }),
      onReload: () => onReload?.(),
    },
    restart: { can, state: restart, onRestart: () => onRestart?.() },
    onRemove,
  }
  const page = showing.kind === 'page'
  const layout = layoutOf(
    { items: page ? items : [], frame: frameEntriesOf(frameParts), help: helpEntriesOf(frameParts), controls: page ? controlsOf(controlParts) : [] },
    modeFor(room),
    pinsFor(room),
    fold,
    signalFormFor(width),
  )

  return (
    /*
     * No background on the container itself, and no pointer either.
     *
     * The module's page is painted UNDERNEATH this — see `App.tsx` — so
     * anything opaque here would hide it, and anything that takes the pointer
     * here would swallow clicks meant for it. The parts that need to be seen
     * and pressed opt back in one at a time: the header, the fault line, and
     * whichever notice is standing in for a page that is not there.
     *
     * The border stays, because the border is the container. It is the only thing
     * that says where one module ends and the next begins.
     */
    <div
      /*
       * A folded container is as tall as its header and no taller.
       *
       * The grid gives it two rows — fifty-six pixels, the smallest that can
       * hold a thirty-two pixel header. The first version of this folded to TWO
       * rows and drew only its own thirty-four pixels, leaving the rest of the
       * row as canvas — on the reasoning that a header with twenty-two pixels
       * of empty card under it reads as a container that failed to load.
       *
       * That reasoning was right about the card and wrong about the space. The
       * emptiness did not go away; it moved outside the container, where the grid
       * was still holding fifty-six pixels for something drawing thirty-four.
       * The person folding a container to reclaim space got twenty-two pixels of
       * nothing between it and its neighbour, which is the same waste with a
       * transparent background — and it looked, in their words, weird.
       *
       * So a folded container is ONE row, and the header fills it exactly. Nothing
       * is reserved that is not drawn. One row is twenty-four pixels against a
       * header that wants thirty-two, so the header goes dense when folded
       * rather than the grid going coarse: the controls shrink, which is a
       * change to one CSS rule, instead of every container on every canvas getting
       * taller to make room for the folded case.
       */
      /*
       * The ring is the selection, and the checkbox is only how you set it.
       *
       * A tick in a thirty-two pixel header is legible when you are reading
       * that header and invisible from across a canvas of eight containers,
       * which is exactly the distance the question "which ones did I pick?" is
       * asked from. So the border of the selected container changes colour and
       * grows a ring — the border being, as the essay above says, the one thing
       * that says where one module ends and the next begins.
       *
       * `ring-inset`, because a ring drawn outside the border would be painted
       * over the eight pixels of margin the grid puts between containers and
       * would touch its neighbour.
       */
      /*
       * `@container/container` so the header can ask how wide THIS container is.
       *
       * Not a media query, because the question is not how big the screen is —
       * it is how many of six controls fit in a column somebody dragged to two
       * grid columns while the window is 1400 pixels wide. Every module in this
       * workspace already sizes itself this way; the host's own chrome did not,
       * and this is what that cost.
       */
      className={
        (selected
          ? 'container-frame border-primary ring-primary/60 pointer-events-none @container/container relative flex h-full flex-col overflow-hidden rounded-lg border ring-2 ring-inset'
          : 'container-frame pointer-events-none @container/container relative flex h-full flex-col overflow-hidden rounded-lg border')
        + (arrangedBy ? ' outline-primary/70 outline-2 -outline-offset-4 outline-dashed' : '')
      }
      /* Arranged by an agent, until the person arranges it or presses Undo (`ArrangeMark.tsx`). */
      data-arranged-by={arrangedBy ?? undefined}
      /* Picked out: its coloured border stands whatever border Settings › Appearance chose (`index.css`). */
      data-picked={selected ? 'true' : undefined}
      /* Which module this container is showing, for anything that has to find
         one container on the canvas by what is in it. */
      data-module={presence.id}
      /* A module that says `reveal: 'over'` (protocol 2.42.0): in focus mode
         its rows reveal OVER its page and never resize it (`index.css`,
         `host/reveal.ts`). */
      data-reveal={revealModeOf(presence.module) === 'over' ? 'over' : undefined}
      /* Whether this container's rows hide until revealed — on hover, click or long press, as
         Settings › Appearance says (`shared/appearance.ts`); the `[data-rows='hide']` rules in `index.css`. */
      data-rows={rowsHide(mode) ? 'hide' : undefined}
      data-rows-mode={mode}
      data-fold={fold || undefined}
      data-tiled={tiled ? (ownTile ? 'own' : 'host') : undefined}
      /* In focus mode, the pointer over any part of this container that the
         host document can see — its header, its footer, a cover or notice —
         holds the reveal; the module's page holds it from the frames layer.
         See `host/reveal.ts`. */
      {...revealHandlers(reveals, presence.id, 'chrome')}
      {...focusHandlers(reveals, presence.id)}
      data-revealed={revealed ? 'true' : undefined}
    >
      <ContainerHeader
        grip={grip}
        presence={presence}
        showing={showing}
        name={name}
        nameTitle={nameTitle}
        fit={fit}
        revealed={revealed}
        layout={layout}
        items={items}
        frameParts={frameParts}
        feedback={feedback}
        standing={standing}
        pressing={pressing}
        footerDrawn={footerDrawn}
        selected={selected}
        onSelect={onSelect}
        activity={activity}
        onActivitySeen={onActivitySeen}
        onWaitingQuestion={onWaitingQuestion}
        canvas={canvas}
        version={version}
        current={current}
        onVersion={onVersion}
        onPress={onPress}
        onKeyboard={onKeyboard}
        surface={surface}
        pressNote={pressNote}
        reloaded={reloaded}
        onReloadSeen={onReloadSeen}
        filters={filters}
        chosen={chosen}
        onChoose={onChoose}
        onEverything={onEverything}
        clear={clear}
        onClear={onClear}
        refresh={refresh}
        refreshEvery={refreshEvery}
        onRefresh={onRefresh}
        onRefreshEvery={onRefreshEvery}
        onSettings={onSettings}
        kehikko={kehikko}
        space={space}
        collapsed={collapsed}
        tiled={tiled}
        collapseMakes={collapseMakes}
        foldedBy={foldedBy}
        foldRows={foldRows}
        onCollapse={onCollapse}
        onTile={onTile}
        onRemove={onRemove}
      />
      <ContainerBody
        role={role}
        presence={presence}
        showing={showing}
        name={name}
        body={body}
        loading={loading}
        coverDetail={coverDetail}
        fault={fault}
        collapsed={collapsed}
        tiled={tiled}
        fold={fold}
        revealed={revealed}
        source={source}
        footed={footed}
        ownTile={ownTile}
        standing={standing}
        notice={notice}
        can={can}
        oneEpic={oneEpic}
        activity={activity}
        find={find}
        beneath={beneath}
        width={width}
        expand={expand}
        onFooterPress={onFooterPress}
        onKeyboard={onKeyboard}
        onStarted={onStarted}
        onRestart={onRestart}
        onReload={onReload}
      />
      {moveSessions ? <SessionMove project={moveSessions.project} module={presence.id} name={name} open={moving} onClose={() => setMoving(false)} /> : null}
    </div>
  )
}

/** A container nobody wired a press to: said, rather than a row that does nothing. */
function unpressable(): Promise<Pressed> {
  return Promise.resolve({ ok: false, why: 'Nothing here takes a press.' })
}
