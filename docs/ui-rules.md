# UI rules, as checks

Each rule the host's page keeps, and the check that holds it. A rule here is a check, not advice: when a
rule changes, its check changes with it. A rule the machines cannot see yet says so.

## Where the checks run

| Check | What it reads | Where it runs |
| --- | --- | --- |
| `checkUi` in `test/ui/invariants.js` | the DOM as it stands; with layout in a real browser | every page every browser test opens, after it settles and after every press (`watchUi`, injected by `dev/ui-guard.mjs`); the state matrix in happy-dom |
| `watchUi` in `test/ui/invariants.js` | what one press did: focus, what moved | every press on every page of a browser test, and of the behaviour suite's screens tier |
| axe-core | serious and critical violations only | each page once it has settled, and again whenever a menu opens (what an open modal hides, `data-aria-hidden`, is read when it is not hidden). A read starts only when nothing is fading or folding (`document.getAnimations()`, at most 3 s) and a frame has been drawn since, is read again when something began to move during it (three reads at most; what the third finds on a page still moving is said, with "did not settle"), and a contrast found under an ancestor whose computed opacity is under 1 (a container fading in) is read again once that is opaque (at most 2 s; still translucent on the third read, it is kept). |
| the state matrix (`dev/visual/uiStatesStandIn.tsx`) | every component with a lifecycle, in every state | happy-dom on every pull request (`test/ui/state-matrix.test.tsx`); Chromium and WebKit at 380, 280 and 200 px, light and dark (`dev/visual/ui-states.shots.mjs`) |
| `test/ui/lint.test.ts` | the source | every pull request |
| `test/ui/contrast.test.ts` | the theme's colours in `src/index.css`, light and dark | every pull request |

Every violation fails the run that found it, unless `test/ui/allowlist.json` lists it. That list holds what
was already there when the gate went up, says why for each, and only shrinks
(`test/ui/allowlist.test.ts`): fix a new violation, do not list it.

An entry names what the element IS, never the path to it: `who` is its role (or tag) and its `data-testid` or
else its accessible name (`switch "Wake when idle"`, `button[data-testid="settings-gear"]`), and `within`, if
given, is one named ancestor anywhere above it (`footer[data-testid="app-footer"]`). `*` stands for any run of
characters. The same switch rendered in a tab panel or a scroll area is the same finding, so the same entry.

`KEHIKOT_UI_INVARIANTS=report` makes a browser run say every violation and fail on none; `off` turns the
guard off. Each run writes what it found to `$SHOTS/ui-invariants/*.jsonl`.

## The host's own promises

| Rule | Check | What it holds |
| --- | --- | --- |
| A module's strings are text | `module-text-is-text`, `lint:no-inner-html` | No `dangerouslySetInnerHTML` or `innerHTML =` in the page. An element marked `data-module-text` holds text, never elements. |
| The header is one row | `header-one-row` | The controls of every `<header>` lie in one row (their span is no more than 1.6 rows). At 380, 280 and 200 px, folded too, in the state matrix and `dev/header-fit.drive.mjs`. |
| The header fits | `header-not-clipped`, `header-no-overlap` | No control of a header lies outside it, and no two lie on each other. |
| The bar folds, never clips | `header-not-clipped`, `test/bar-fold.test.ts` (`barTrailFor`) | In a window under 480 px, and wider where they would not fit (the bar measures itself), Updates, Settings, Help, the host's tools and Kehikko modules fold into one "⋯" menu (`src/host/barFold.ts`); the Inbox control never folds. Under 480 Back, Forward and Reload are one "⋯" too, and under 360 the breadcrumbs show only where you are (`src/host/placeCrumbs.ts`). Every row of the "⋯" keeps its control's name and is reached by keyboard (a Radix menu). `dev/header-fit.drive.mjs` measures the bar at 480, 400, 320 and 280 px. |
| A kehikko fits the app | `header-not-clipped`, `test/narrow-canvas.test.ts` (`leastColumns`) | Every container is drawn where its kehikko puts it, inside the canvas, at every width; a canvas is never redrawn as one column (that grew the page past the window, 0.20.0). A drag cannot make a container narrower than 120 px. |
| Every container of a kehikko is seen at once | `kehikko-fits`, `lint:no-clip-on-canvas`, `dev/fill-to-bottom.drive.mjs` | On the host's page, every container of the kehikko (`[data-module]` on `<main data-canvas>`) lies inside the canvas's own area (its client box, 1 px allowed), and the document does not scroll (`html`/`body` no bigger than the window, 1 px allowed): all modules of a kehikko are confined to the app's own size (0.20.0 stacked a kehikko into one column and it scrolled; no rule saw it, see below). Not judged: a container not shown (the still copy of a kehikko being left, one being prepared) and a grid `in-motion` (a drag, a resize, a fold gliding), each judged where it comes to rest. A scroll is the symptom and stays visible: no `overflow: hidden` or `clip` on `html`, `body`, `#root`, the shell (`data-shell`), the canvas or the grid — in a stylesheet, `index.html`, JSX or at run time (`test/ui/lint.test.ts`). One is listed, in `CLIP_KEPT`: the shell's `overflow-hidden`, which keeps the document from scrolling the bar off the screen (`test/shell.test.ts`); it clips no container, since the canvas inside scrolls where it shows and `kehikko-fits` fails any container outside the canvas. On a short window the gap between rows gives way (8 px down to 1, never touching: `rowGapFor` in `src/shared/fit.ts`), so 56 rows always fit and a fold still holds its header (`foldedRowsAt`); nothing on the canvas scrolls. The drive holds a typical kehikko and one of twelve narrow columns to it at 1280 × 823, 1280 × 520, 1280 × 360 and at 380, 280 and 200 px wide (screenshots: the `kehikko-fits-shots` artifact of the visual workflow). Judged where the layout comes to rest: a container found outside is measured again every 100 ms for at most 2 s (a grid lays out again a few frames after the window changes size); one still outside then fails, and says it did not settle when the window had just changed size (`test/ui/invariants-axe-still.test.ts`). |
| A fold is tall enough for its header | `folded-least-height`, `test/narrow-canvas.test.ts` (`foldedRowsAt`) | A folded container is at least max(2 rows, 24 px) high (twice that folded to two rows), whatever a row is on a short window: never the 13 px header WebKit drew on a 700 px window. |
| Focus goes somewhere (`focusAfter`) | `focus-not-lost` | After a key press on a control, or a press on a control that then goes away (a menu item), focus comes to rest somewhere other than the body (waited for up to 2 s: a module frame takes focus late). Held by one mechanism, `keepFocus` in `src/host/focusKeep.ts`: after such a press, focus left on the body goes to the control, else the trigger of the menu, popover or dialog it was in, else the first control still in place in its nearest container, else the canvas (`[data-focus-home]`, `tabindex=-1`: never a stop for Tab); quietly (`data-quiet-focus`), so no tooltip rises for it. Never allowed (`test/ui/allowlist.test.ts`); the presses of gh#845 are in `test/ui/focus-keep.test.ts`. |
| Never colour alone | `not-colour-alone`, `lint:not-colour-alone` | An empty mark in a state's colour (a dot) is named (`aria-label`, `title`, `role="img"`), or is `aria-hidden` beside words. In the source, a self-closing coloured `span`/`div`/`i` has one of those. |
| Words can be read (WCAG AA, 4.5:1) | `theme-contrast`, `lint:text-full-strength`, `axe:color-contrast` | Every text colour of the theme meets 4.5:1 on every surface it is drawn on, light and dark (`test/ui/contrast.test.ts`, which names the pairs). Words are those colours at full strength: no `text-<colour>/NN` and no bare `opacity-NN` in `src/`, but for what cannot be pressed or has no words, listed by file and count in `DIMMED` (`test/ui/lint.test.ts`). Words in amber or green are `-800` in light (`-600`/`-700` are under 4.5:1 on a container): held by review and axe, not yet a check of the source. |
| Nothing washes the canvas at rest | `no-canvas-tint`, `test/canvas-tint.test.ts`, `dev/canvas-tint.drive.mjs` | No text selection is painted over a container or a module's page (the host's chrome is `user-select: none`; fields, `pre` and `code` stay selectable; Escape clears what is left), and no translucent layer covers most of the window unless a named dialog says what it is and how to leave. A drag ends on pointerup, pointercancel, dragend, drop, blur, Escape and visibilitychange (`endsGesture`). |
| An update says its step, time and bar | `step-says-step-time-bar` | Every `StepProgress` that runs has a step line with a clock (`0:12`) and a progress bar; a failed one says why. |

## The standard ones

| Rule | Check | What it holds |
| --- | --- | --- |
| One progress indicator per running job | `one-progress-per-job`, `lint:progress-only-in-step-progress` | One visible `role="progressbar"` per job (by its `StepProgress`'s module, else by the row it is in). In the source, a bar is `<Progress>`, a job's bar is `<StepProgress>`, and `role="progressbar"` is written only in `src/components/ui/progress.tsx`. |
| No duplicate ids | `unique-ids` | An `id` names one element. |
| Every control has an accessible name | `accessible-name` | Buttons, links, fields and every ARIA control role, when shown, have a name (labelledby, `aria-label`, a label, words, `alt`, `title`, a placeholder). |
| No control inside a control | `no-control-in-control`, axe `nested-interactive` | An option, tab, radio, switch, checkbox, checked menu item or button holds nothing that can be pressed or focused: its contents are its name. A row with its own buttons is a grid row whose cell holds them (the space picker, `SpaceRow.tsx`). |
| Every dialog is named | `dialog-named`, axe `aria-dialog-name`, the type of `PopoverContent` | Every `role="dialog"` says what it is (`aria-label`, `aria-labelledby` or a title). The shared popover takes no content without one. |
| A menu, listbox or grid holds only its own | `owned-roles`, axe `aria-required-children` | A menu holds menu items, their groups and separators; a listbox options; a grid rows of cells; a list list items. A live region, a field or a button beside them goes outside (the order switch's status line is drawn in the body). Wrappers with no role are looked through, as axe does. |
| axe has no serious or critical violations | `axe` (reported as `axe:<rule id>`) | axe-core's own rules, at serious and critical impact. |
| No horizontal overflow at 200/280/380 px | `no-horizontal-overflow` | The document is never wider than the window. It reads only the document's width: a kehikko too tall for its canvas (0.20.0) scrolled inside `<main>`, which `overflow-auto` keeps from the document, inside a shell whose `overflow-hidden` keeps any scroll from it — `kehikko-fits` is the rule for that. |
| Nothing clipped or overlapped in the header | `header-not-clipped`, `header-no-overlap` | As above. |
| No layout shift when a menu opens | `menu-no-layout-shift`, `lint:menu-in-portal` | When a press opens a menu, listbox or popover, nothing outside it — no control, header, footer, landmark, container or breadcrumb — moves or resizes by more than 1 px. What is judged is from the last frame before the menu appeared to the moment the page settles or the next press begins, whichever is first: what the next press does is that press's. A tooltip showing is not a menu opening. Nothing may change what is behind a menu because it opened (the kehikko reel takes the menu's order again when the menu closes, not as it opens), nor because news came while it was open (the bar's "2 updates" is said once the menu closes: `useHeldBehindMenus`). In the source, a menu, popover or tooltip is the shared one in `src/components/ui/`, whose content is drawn in a portal, never in the flow beside its trigger. |
| Focus never lost to body after an action | `focus-not-lost` | As above. |
| No text in two places at once for one fact | `text-once` | Within one module row (the update drawn inside it included) or update row, one sentence (12 characters or more, digits ignored) is said once. A dialog or menu is a list of rows: the same words in two rows are two facts. |

## Not yet a check

- A module's strings never become a link or a URL that is opened: held by review and `src/host/header.ts`.
- The module pages (each module's own frame) are not checked by the host's run: `watchUi` arms only the
  window's top frame. The checker is one file with no imports, so a module can run it through the protocol
  package's test kit the same way (see the proposal in the pull request that brought this file).
