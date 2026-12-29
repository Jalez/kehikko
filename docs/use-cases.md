# What Kehikot is for

The use cases, in the person's words. An id is for good: reword a line freely, never reuse or rename its id. Each is
covered by at least one scenario in `behaviour/features/`, or is in `behaviour/uncovered.json`, which only shrinks
(the behaviour suite holds the tags; `bun run check:use-cases` the shrinking). "Covered" means a scenario walks it, not that every word of the line is tested.

## Project

- **UC-PROJ-1** I open the app on a project, the first run included.
- **UC-PROJ-2** I switch project, and a project that is missing is said.
- **UC-PROJ-3** I move or rename a project's folder, and a module that asks about the old folder is told where it went.

## Checklist maintenance

- **UC-OBJECTIVE-1** I keep my open changes in a space ready for review and decide what to do when repairs stall.
- **UC-OBJECTIVE-2** I keep an ordered group of spaces moving before their changes exist and see which dependency holds the next merge.

## Spaces

- **UC-SPACE-1** I make, rename, move, delete and restore a space, at any depth.
- **UC-SPACE-2** I go to a space (picker, crumbs, pins) and go back.
- **UC-SPACE-3** I plan sub-spaces as a chain, and start and stop them.
- **UC-SPACE-4** I follow one child run through its reports and final handoff, even across a restart.
- **UC-SPACE-5** A sub-space's question wakes the idle conversation of the space above it once, or I read why it waits.
- **UC-FINDING-1** I preview and pass selected review evidence to a new implementer, even when the start waits.

## Kehikko

- **UC-KEH-1** I choose, swap, duplicate and set up a space's kehikko. I can switch with a click, the keyboard or a horizontal wheel gesture. Modules I keep move and resize without restarting. Others fade in or out in place. With reduced motion, nothing slides.
  Choose a kehikko by name in the footer. The arrows, horizontal swipe or wheel, and Alt+Shift+[ and Alt+Shift+] cycle through the list. Use **+ New kehikko** to create one. Open the **up chevron** beside any name without switching to it. **Settings** (F2) lets you rename it, edit its skills and choose agents for this space under **Agents**. **Duplicate** opens a new copy. You can also save the arrangement as a layout. The footer remembers its first order for this project on this device and appends new names. Drag a name to the left or right half of another name to insert it at the marker. Hold near an edge to scroll. With a name focused, Alt+Left or Alt+Right moves it one place. Moving across rows joins the target section. **Delete** asks for a second press to confirm. Escape cancels, and the last kehikko cannot be deleted.
  In project settings under **Base branch & footer**, I can turn on **Show named sections on this device**, add or rename sections and choose one for each kehikko. Nonempty rows appear in creation order, with Ungrouped last. Removing a section returns its kehikkos to Ungrouped. Turning sections off restores the compact row and remembers my choices.
  Left and Right step across rows and wrap. Up and Down move between rows. Horizontal gestures scroll a crowded row and switch kehikkos elsewhere. Home and End reach the first and last kehikko. Each row scrolls horizontally, and the footer scrolls vertically after four rows or a quarter of the window. Preferences live in this browser profile by project ID and kehikko key (local ID for older entries). Clearing site data or changing origin resets them. No project file or database migration is needed.
- **UC-CONT-1** I place, move and resize containers.
- **UC-CONT-2** I fold, expand and focus a container.
- **UC-CONT-3** A kehikko fits the app with no scrolling, on a narrow canvas too.
- **UC-BAR-1** I use the footer, the filters and find.

## Modules

- **UC-MOD-1** A module's page shows, takes my input and survives a switch.
- **UC-MOD-2** I use a module's header menus, and an agent presses an item it may.
- **UC-MOD-3** I install a module from the official list, or propose one for it.
- **UC-MOD-4** I update a module or the app, read what changed, and roll back.
- **UC-MOD-5** I uninstall a module, and it stays gone.
- **UC-MOD-6** A module that fails recovers: restarted, reloaded, watched.
- **UC-MOD-7** I use a module's settings, help, intro and skills, and my own modules.
- **UC-MOD-8** I see the native page through its module frame and my theme’s background returns when I hide the last page.

## Inbox

- **UC-INBOX-1** I see, go to and dismiss items, and jump to the next that needs me.

## Agents

- **UC-AGENT-1** An agent session knows its place, moves, and reports to its parent space.
- **UC-AGENT-2** Agent sessions message each other and post notices.
- **UC-AGENT-3** An agent gets the door's tools and skills, and only what it is granted.
- **UC-AGENT-4** Each kehikko has its own primary agent: work started there and news to that place go to it.
- **UC-AGENT-5** I can ask Root to open one project-wide primary agent preview and approve it myself, see exceptions and keep layouts, secondary choices and running sessions.
- **UC-AGENT-6** A space's primary agent hands out its work and gets the reports, and the secondary does while the primary is out of usage.

## Work

- **UC-TRACK-1** I choose tracker sources, read issues and pull requests, check revisions, CI including skipped jobs, conflicts while awaiting approval and reviewer replies, and adopt them.
- **UC-WT-1** A space has a worktree of its own.
- **UC-DEV-1** I run a module from my own folder.
- **UC-WEB-1** An agent shows me a web page on the kehikko.
- **UC-APP-1** I connect an app of mine, and what it sends reaches the space I chose.
- **UC-FEED-1** I send feedback as an issue.
- **UC-PERF-1** I record performance, and an idle app stays quiet.

## Security

- **UC-SEC-1** A program without the launch secret is refused; the programs I started carry it and are answered.
- **UC-SEC-2** Only my page changes what is mine to change: another site, a module's page and a program are refused.
- **UC-SEC-3** A module is answered only what its manifest declared.
- **UC-SEC-4** Nothing reaches outside where it may: a folder outside my home and projects, a path dressed as a release, a list in the app's own name.
- **UC-SEC-5** A module's address reaches only that module's own process.

## Writing a test

- A test is a scenario in `behaviour/features/*.feature`, tagged with what it covers: `@UC-…` above `Scenario:`.
  Its sentences are bound to step definitions in `behaviour/steps/`. There are no unit or integration tests.
  `test/` holds only checks of the checkout (sizes, imports, budgets); a new file there fails
  `bun run check:test-files`.
- One happy path through the use case, plus at most one failure: the one that matters to the person.
- Nothing about layout: no sizes, positions, classes or colours. Steps say what the person or the agent can tell.
- A policy check (a budget, a lint) is not a use case: it is a script in `dev/` that `bun run verify` runs.
