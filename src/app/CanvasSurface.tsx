import { useRef, type ComponentProps, type ReactNode } from 'react'
import { LayoutTemplate } from 'lucide-react'

import { contextsBeforeSwitch, handoffContexts } from './inboxSession.ts'
import { Expanded } from '../canvas/Expanded.tsx'
import { Frames } from '../canvas/Frames.tsx'
import { MissingProject } from '../canvas/MissingProject.tsx'
import { Underlay } from '../canvas/Underlay.tsx'
import type { useCalmSwitch } from '../canvas/useCalmSwitch.ts'
import { findControls, type Finds } from '../canvas/useFinds.ts'
import { Button } from '../components/ui/button.tsx'
import { EXPANDED_BODY } from '../host/expand.ts'
import type { Framing } from '../host/framing.ts'
import { openLayouts } from '../host/onboardingClient.ts'
import type { Presence, RegistryView } from '../host/registry.ts'
import { layerStyle } from '../host/switching.ts'
import type { Canvas } from '../shared/canvases.ts'
import type { Project } from '../shared/projects.ts'
import { CanvasGrid } from './CanvasGrid.tsx'

type GridProps = ComponentProps<typeof CanvasGrid>
type FramesProps = ComponentProps<typeof Frames>

export interface CanvasSurfaceProps {
  surface: (element: HTMLElement | null) => void
  project: Project | null
  /** "Locate…", for a project whose folder is gone. */
  onLocate: (project: number) => void
  registry: RegistryView | null
  looking: boolean
  open: Pick<Canvas, 'id' | 'placements'> | null
  calm: ReturnType<typeof useCalmSwitch>
  width: number | null
  moving: GridProps['moving']
  gliding: GridProps['gliding']
  laid: GridProps['laid']
  rowHeight: GridProps['rowHeight']
  rowGap: GridProps['rowGap']
  onLayoutChange: GridProps['onLayoutChange']
  gestures: GridProps['gestures']
  containers: GridProps['containers']
  wiring: GridProps['wiring']
  framings: readonly Framing[]
  drawnFramings: FramesProps['framings']
  context: FramesProps['context']
  contextsFor: FramesProps['contextsFor']
  inboxSessionModule?: string
  controls: FramesProps['canvas']
  bus: FramesProps['bus']
  presses: FramesProps['presses']
  watcherFor: FramesProps['watcherFor']
  onDocument: FramesProps['onDocument']
  reveals: FramesProps['reveals']
  liveRects: FramesProps['live']
  expandedNow: Framing | null
  byId: ReadonlyMap<string, Presence>
  body: (id: string) => (element: HTMLElement | null) => void
  setExpanded: (expanded: null) => void
  remeasure: () => void
  finds: Finds
}

/**
 * The canvas surface: the grid of containers, the pages beneath them, the
 * container shown large and the still copy of a kehikko being left. Moved out
 * of `App.tsx` as it was drawn there; `App` hands it what it made.
 */
export function CanvasSurface({
  surface,
  project,
  onLocate,
  registry,
  looking,
  open,
  calm,
  width,
  moving,
  gliding,
  laid,
  rowHeight,
  rowGap,
  onLayoutChange,
  gestures,
  containers,
  wiring,
  framings,
  drawnFramings,
  context,
  contextsFor,
  inboxSessionModule,
  controls,
  bus,
  presses,
  watcherFor,
  onDocument,
  reveals,
  liveRects,
  expandedNow,
  byId,
  body,
  setExpanded,
  remeasure,
  finds,
}: CanvasSurfaceProps): ReactNode {
  // Keep the outgoing pages' context during the fade. An exact Inbox route must also
  // be available to its arriving frame's first greeting, before its module restores a chat.
  const heldContext = useRef(context)
  const heldContexts = useRef(contextsFor)
  if (!calm.pagesStill) {
    heldContext.current = context
    heldContexts.current = contextsBeforeSwitch(contextsFor, inboxSessionModule)
  }
  const frameContexts = calm.pagesStill ? handoffContexts(heldContexts.current, contextsFor, inboxSessionModule) : contextsFor
  return (
    <>
      {/*
       * The canvas, and the only row of the shell that gives.
       *
       * `flex-1` takes whatever the strip above has not taken, and
       * `overflow-auto` is what happens when the arrangement wants more than
       * that: the CANVAS scrolls, and the window does not. Those are two
       * different behaviours and only one of them is acceptable — a document
       * that scrolls carries the strip, and the error line in it, off the
       * screen, which is the one thing an always-visible strip must not do.
       *
       * `min-h-0` is the load-bearing class and it looks redundant. A flex item
       * defaults to `min-height: auto`, which means "never shrink below your
       * content" — so `flex-1` alone would let a tall arrangement push this
       * row past the bottom of the window, and the `overflow-hidden` on the
       * shell would then CLIP the containers at the bottom rather than letting
       * anybody scroll to them, which is worse than the scrolling page it was
       * meant to prevent. `overflow-auto` happens to force the same `0` today,
       * so this is belt and braces; it is written down because the day
       * somebody changes the overflow the failure is silent and the missing
       * pixels are at the bottom of the screen where nobody is looking.
       *
       * ## And the pages still line up after a scroll
       *
       * Worth being explicit about, because this is where it could have gone
       * wrong. Every module's page is positioned from a measured rectangle
       * rather than by being inside its container — see `Frames.tsx` — and
       * `host/rects.ts` measures in the SURFACE's content coordinates, adding
       * `scrollTop` back to a viewport-relative reading. That is exactly the
       * arithmetic a scrolling canvas needs: the frames layer is inside this
       * element and scrolls with its content, so a page and its container move
       * together and the offset cancels. Measured rather than assumed —
       * `dev/viewport.mjs` scrolls the canvas to the middle of its travel and
       * asserts every page is within zero pixels of its container's body.
       */}
      {/* `data-canvas`: the kehikko's area, which every container lies inside and which never clips one
          (`kehikko-fits` and `lint:no-clip-on-canvas`, docs/ui-rules.md). */}
      <main ref={surface} data-focus-home="" tabIndex={-1} className="relative min-h-0 flex-1 overflow-auto outline-none" data-canvas="">
        {/* A project whose folder is gone opens on the sentence, not on a canvas
            whose modules would be pointed at a path that is not there. */}
        {project?.missing ? (
          <MissingProject project={project} onLocate={() => onLocate(project.id)} />
        ) : (
          <>
        {/* Not over the still copy of a kehikko being left: an empty kehikko
            says so once it is the one shown. */}
        {containers.length === 0 && !calm.holding ? (
          <Nothing registry={registry} looking={looking} empty={open !== null && open.placements.length === 0} />
        ) : null}

        {/*
         * Every module's page, loaded once and positioned to line up with the
         * container that asked for it. Outside the grid, because the grid is what
         * comes and goes when somebody switches kehikko — see `Frames.tsx`.
         *
         * UNDER the grid, and that is a correction. It used to be painted on
         * top, which put an iframe over the bottom-right corner of every container —
         * exactly where `react-grid-layout` puts its resize handle. The handle
         * was still there and still worked; nothing could reach it. Containers could
         * not be resized at all, which is also why they ended up stuck at
         * whatever width they last had.
         *
         * So the pages sit beneath and the containers are transparent over them:
         * see `Container.tsx` for the body that lets both light and the pointer
         * through, and `index.css` for the grid item that does the same while
         * keeping its handle live.
         */}
        {/*
         * The kehikko arriving. Above the pages, so the container's own chrome
         * — its header, its edge, and the resize handle in its corner — is never
         * underneath one; the stacking is this element's, because while it
         * fades its opacity makes it a stacking context of its own and the
         * order has to hold through that.
         *
         * While a switch prepares it, it is drawn at its final size, invisible
         * and `inert`: no click, no Tab, no screen reader reaches a kehikko
         * that is not shown yet. See `canvas/useCalmSwitch.ts`.
         *
         * `pointer-events-none`, and that is the line this element cannot do
         * without. It is as big as the canvas and stacked above the pages, so
         * without it every click and wheel meant for a module's page landed on
         * this div instead, and with no click there is no focus to type into:
         * 0.1.54 and 0.1.55 shipped that, in every browser, and no module page
         * took input. The rule in
         * `index.css` that makes the grid transparent to the pointer covers
         * the grid and its items, not a wrapper put around them — any layer
         * added over the pages needs the same, and `dev/pages-take-input.drive.mjs`
         * (run by `bun test`) is what proves it with a real pointer.
         */}
        <div
          ref={calm.incomingRef}
          data-switch={calm.phase}
          data-glide={calm.glide ? '' : undefined}
          inert={!calm.interactive}
          className="pointer-events-none relative z-[1] h-full"
          style={layerStyle(calm.incoming)}
        >
        {width === null ? null : (
        <CanvasGrid
          containers={containers}
          wiring={wiring}
          width={width}
          moving={moving}
          gliding={gliding}
          laid={laid}
          rowHeight={rowHeight}
          rowGap={rowGap}
          onLayoutChange={onLayoutChange}
          gestures={gestures}
        />
        )}
        </div>

        {/*
         * The frames layer comes AFTER the grid, and that is a tab order rather
         * than a stacking order.
         *
         * The pages still sit beneath the containers: `Grid` below is
         * positioned with `zIndex: 1` and this layer is not, so painting is
         * decided by z-index and is indifferent to which of them is written
         * first. What DOM order decides is where the keyboard goes.
         *
         * Written first, this layer put every module's entire interior ahead of
         * every container's own controls. Tabbing across a canvas of five
         * modules meant traversing a paper reader, a diff and a live terminal —
         * which swallows tab stops by the dozen — before reaching the first
         * fold, pin or remove. Those controls are frequent and small, and they
         * were effectively unreachable by keyboard on any busy canvas.
         *
         * So the chrome is reachable first and each module's interior after it,
         * which is also the order a person would describe the canvas in: the
         * containers, and then what is inside them.
         */}

        {calm.left ? (
          <Underlay
            from={[...calm.left.values()]}
            to={framings.flatMap((one) => (one.shown && one.rect ? [one.rect] : []))}
            look={calm.underlay}
          />
        ) : null}
        <Frames
          framings={drawnFramings}
          context={calm.pagesStill ? heldContext.current : context}
          contextsFor={frameContexts}
          canvas={controls}
          bus={bus}
          presses={presses}
          watcherFor={watcherFor}
          onDocument={onDocument}
          moving={moving}
          reveals={reveals}
          live={liveRects}
          still={calm.pagesStill}
          layer={layerStyle(calm.pages)}
          raised={expandedNow?.module.id ?? null}
          glide={calm.glide}
        />
        {/* The container shown large (`host/expand.ts`): its panel, whose hollow body the page above is laid over. */}
        {expandedNow && open ? (
          <Expanded
            key={`${open.id}|${expandedNow.module.id}`}
            id={expandedNow.module.id}
            name={byId.get(expandedNow.module.id)?.name ?? expandedNow.module.id}
            body={body(EXPANDED_BODY)}
            onWaitingQuestion={wiring.openWaitingQuestion(expandedNow.module.id)}
            onShrink={() => setExpanded(null)}
            onMoved={remeasure}
            find={findControls(finds, expandedNow.module.id)}
          />
        ) : null}
          </>
        )}
        {/* The still copy of the kehikko being left, while the next is
            prepared and as it fades. Filled and emptied by `useCalmSwitch`,
            never by React. */}
        <div ref={calm.outgoingRef} aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-[1]" style={layerStyle(calm.outgoing)} />
        {calm.slow ? <Arranging /> : null}
      </main>
    </>
  )
}

/**
 * A switch (of kehikko, project or space) that is taking longer than it should: a thin bar along
 * the top of the canvas, said only after `slowMs` (`host/switching.ts`), so a switch that is quick
 * never flashes it. The kehikko being left is still on screen under it, and nothing moves around it:
 * it takes no room and no pointer. Its words are for a screen reader; still under reduced motion
 * (`src/skeleton.css`).
 */
function Arranging() {
  return (
    <div role="status" className="switch-bar z-[2]" data-switch-bar="">
      <span className="sr-only">arranging…</span>
    </div>
  )
}

/**
 * An empty canvas, explained.
 *
 * The one place the host says anything about itself, and it says it only when
 * there is nothing else on screen. A black rectangle with no modules on it and
 * no words is indistinguishable from a program that failed to start.
 */
function Nothing({ registry, looking, empty }: { registry: RegistryView | null; looking: boolean; empty: boolean }) {
  const registered = registry?.presences.length ?? 0
  return (
    <div className="text-muted-foreground pointer-events-none absolute inset-x-0 top-1/3 flex flex-col items-center gap-3 text-center text-sm">
      {looking && !registry ? (
        <p>Asking every registered program what it is…</p>
      ) : registered ? (
        <p>
          {registered} module{registered === 1 ? '' : 's'} registered, none on this kehikko. Put one here from
          <span className="text-foreground"> Kehikko modules</span>, above right.
        </p>
      ) : (
        <p>
          Nothing is registered. A module is a program you run; a registration is a file saying where it
          answers.
        </p>
      )}
      {/* An empty kehikko is where a suggested layout helps most: one press
          fills it, installing nothing without asking. */}
      {empty && !(looking && !registry) ? (
        <Button variant="outline" size="sm" className="pointer-events-auto" onClick={() => openLayouts('fill')} data-start-layout="">
          <LayoutTemplate className="size-3.5" />
          Start from a suggested layout
        </Button>
      ) : null}
    </div>
  )
}
