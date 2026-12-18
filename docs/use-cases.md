# What Kehikot is for

The use cases, in the person's words. An id is for good: reword a line freely, never reuse or rename its id. Each is
covered by at least one scenario in `behaviour/features/`, or is in `behaviour/uncovered.json`, which only shrinks
(the behaviour suite holds the tags; `bun run check:use-cases` the shrinking). "Covered" means a scenario walks it, not that every word of the line is tested.

## Project

- **UC-PROJ-1** I open the app on a project, the first run included.
- **UC-PROJ-2** I switch project, and a project that is missing is said.

## Spaces

- **UC-SPACE-1** I make, rename, move, delete and restore a space, at any depth.
- **UC-SPACE-2** I go to a space (picker, crumbs, pins) and go back.
- **UC-SPACE-3** I plan sub-spaces as a chain, and start and stop them.

## Kehikko

- **UC-KEH-1** I choose, swap, duplicate and set up a space's kehikko.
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

## Inbox

- **UC-INBOX-1** I see, go to and dismiss items, and jump to the next that needs me.

## Agents

- **UC-AGENT-1** An agent session knows its place, moves, and reports to its parent space.
- **UC-AGENT-2** Agent sessions message each other and post notices.
- **UC-AGENT-3** An agent gets the door's tools and skills, and only what it is granted.

## Work

- **UC-TRACK-1** I choose tracker sources, read issues and pull requests, and adopt them.
- **UC-WT-1** A space has a worktree of its own.
- **UC-DEV-1** I run a module from my own folder.
- **UC-WEB-1** An agent shows me a web page on the kehikko.
- **UC-APP-1** I connect an app of mine, and what it sends reaches the space I chose.
- **UC-FEED-1** I send feedback as an issue.
- **UC-PERF-1** I record performance, and an idle app stays quiet.

## Writing a test

- A new test is a scenario in `behaviour/features/*.feature`, tagged with what it covers: `@UC-…` above `Scenario:`.
  Its sentences are bound to step definitions in `behaviour/steps/`.
  A new test file fails `bun run check:test-files`; `test/test-files.json` lists the ones from before and only shrinks.
- One happy path through the use case, plus at most one failure: the one that matters to the person.
- Nothing about layout: no sizes, positions, classes or colours. Steps say what the person or the agent can tell.
- Touching an old test file is the time to turn what it says about a use case into a scenario.
- An old test file is deleted in the same pull request as the scenario that replaces it, with the evidence that
  nothing is lost. One area at a time, never in bulk.
- A policy check (a budget, a lint) is not a use case: it is a script in `dev/` that `bun run verify` runs.
