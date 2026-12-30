/**
 * The behaviour suite: every `behaviour/features/*.feature`, run by the shared Gherkin runner
 * (`kehikot-module-protocol/testing/gherkin`) with the step definitions in `behaviour/steps/`.
 *
 * The `.feature` files are the source, written by hand: a sentence there runs the one definition that matches it,
 * and the runner fails a sentence with none or several, and a definition no sentence uses. Each scenario is one test,
 * in a world of its own: the feature's `@world:<name>` tag picks it from `WORLDS`. Each scenario names the use cases
 * it covers as `@UC-…` tags, held against `docs/use-cases.md` and `behaviour/uncovered.json`; on main a scenario
 * held back with `@skip` or `@wip` fails the run.
 *
 * The screens tier (`@world:screens`, a real browser) is declared through `browserTest`: it runs only where
 * `KEHIKOT_BROWSER_TESTS=1` (bee, and `.github/workflows/browser.yml`) and is skipped, saying so, everywhere else.
 * `KEHIKOT_BEHAVIOUR_WORLDS=screens` plays only the scenarios of those worlds, which is how the browser runs take
 * the screens tier alone from this file.
 */
import { describe, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { parseFeature, runFeatures, type GherkinWorld, type StepDefinition } from 'kehikot-module-protocol/testing/gherkin'

import { featureFiles } from '../dev/behaviour.ts'
import { idsIn } from '../dev/use-cases.ts'
import { browserTest } from '../test/browser-gate.ts'
import { ciWatchReportSteps, ciWatchSteps } from './steps/ciWatch.ts'
import { handoffWorld, handoffSteps } from './steps/handoff.ts'
import { followsWorld, followsSteps } from './steps/run-follow.ts'
import { objectivesWorld, objectivesSteps } from './steps/objectives.ts'
import { header } from './harness/header.ts'
import { shown } from './harness/shown.ts'
import { withMyApp } from './harness/myApp.ts'
import { screens } from './harness/page.ts'
import { primary } from './harness/primary.ts'
import { tracked } from './harness/tracked.ts'
import { agentModule, onScreen, privateModule } from './harness/updates.ts'
import { updateFeedWorld } from './harness/updateFeed.ts'
import { kehikot } from './harness/world.ts'
import { agentsSteps } from './steps/agents.ts'
import { barSteps } from './steps/bar.ts'
import { footerConfirmationSteps } from './steps/footer-confirmation.ts'
import { footerMenuSteps } from './steps/footer-menu.ts'
import { chainSteps } from './steps/chain.ts'
import { clearingSteps } from './steps/clearing.ts'
import { commonSteps } from './steps/common.ts'
import { connectorSteps } from './steps/connector.ts'
import { containersSteps } from './steps/containers.ts'
import { crownSteps } from './steps/crown.ts'
import { delegatingSteps } from './steps/delegating.ts'
import { deleteSteps } from './steps/delete.ts'
import { developmentSteps } from './steps/development.ts'
import { familySteps } from './steps/family.ts'
import { fitsSteps } from './steps/fits.ts'
import { feedbackSteps } from './steps/feedback.ts'
import { optionActionSteps } from './steps/option-actions.ts'
import { headerSignalSteps } from './steps/header-signal.ts'
import { inboxSteps } from './steps/inbox.ts'
import { kehikkoSteps } from './steps/kehikko.ts'
import { nativeSteps } from './steps/native.ts'
import { moduleExtrasSteps } from './steps/module-extras.ts'
import { noticesSteps } from './steps/notices.ts'
import { officialModulesSteps } from './steps/official-modules.ts'
import { performanceSteps } from './steps/performance.ts'
import { parentWakesSteps } from './steps/parentWakes.ts'
import { pinnedSteps } from './steps/pinned.ts'
import { findingSteps } from './steps/findings.ts'
import { primarySteps } from './steps/primary.ts'
import { projectsSteps } from './steps/projects.ts'
import { protocolSteps } from './steps/protocol.ts'
import { recoverySteps } from './steps/recovery.ts'
import { reportsSteps } from './steps/reports.ts'
import { restartSteps } from './steps/restart.ts'
import { screensSteps } from './steps/screens.ts'
import { switchingSteps } from './steps/switching.ts'
import { securitySteps } from './steps/security.ts'
import { shownSteps } from './steps/shown.ts'
import { spacesSteps } from './steps/spaces.ts'
import { subspacesSteps } from './steps/subspaces.ts'
import { reviewAgainSteps } from './steps/reviewAgain.ts'
import { trackerSteps } from './steps/tracker.ts'
import { updateFeedSteps } from './steps/update-feed.ts'
import { agentModuleSteps, onScreenSteps, privateModuleSteps, updateSteps } from './steps/updates.ts'
import { webSteps } from './steps/web.ts'
import { worktreesSteps } from './steps/worktrees.ts'

const HOST = join(import.meta.dir, '..')

const SCENARIO_MS = 60_000
const SCREENS_MS = 240_000

/** The worlds a `@world:<name>` tag names. */
const WORLDS: Record<string, (scenario: string) => Promise<GherkinWorld>> = {
  kehikot,
  'my-app': withMyApp,
  'on-screen': onScreen,
  'agent-module': agentModule,
  'private-module': privateModule,
  'update-feed': updateFeedWorld,
  tracked,
  header,
  shown,
  screens,
  handoff: handoffWorld,
  follows: followsWorld,
  objectives:objectivesWorld,
  primary,
}

/** The worlds that are the screens tier: declared through `browserTest`, never started on the Mac. */
const BROWSER_WORLDS = new Set(['screens'])

/* Each definition is written for its own world; a sentence runs only in the features of that world. */
const STEPS = [
  ciWatchSteps,
  ciWatchReportSteps,
  handoffSteps,
  followsSteps,
  objectivesSteps,
  commonSteps,
  spacesSteps,
  kehikkoSteps,
  deleteSteps,
  chainSteps,
  familySteps,
  subspacesSteps,
  delegatingSteps,
  parentWakesSteps,
  agentsSteps,
  inboxSteps,
  clearingSteps,
  noticesSteps,
  reportsSteps,
  restartSteps,
  connectorSteps,
  updateSteps,
  onScreenSteps,
  agentModuleSteps,
  privateModuleSteps,
  updateFeedSteps,
  trackerSteps,
  reviewAgainSteps,
  headerSignalSteps,
  optionActionSteps,
  shownSteps,
  screensSteps,
  switchingSteps,
  crownSteps,
  pinnedSteps,
  findingSteps,
  primarySteps,
  projectsSteps,
  protocolSteps,
  recoverySteps,
  performanceSteps,
  worktreesSteps,
  feedbackSteps,
  developmentSteps,
  officialModulesSteps,
  containersSteps,
  webSteps,
  fitsSteps,
  moduleExtrasSteps,
  nativeSteps,
  barSteps,
  footerConfirmationSteps,
  footerMenuSteps,
  securitySteps,
].flat() as unknown as StepDefinition<GherkinWorld>[]

const features = featureFiles()
const worldOf = (tags: readonly string[]) => tags.map((tag) => /^@world:(.+)$/.exec(tag)?.[1]).findLast((name) => name !== undefined) ?? null
/** Each feature's world, by the feature's name: the runner names a feature's block after it. */
const worldByFeature = new Map(features.map(({ file, text }) => parseFeature(file, text)).map((one) => [one.name, worldOf(one.tags)]))
/** `KEHIKOT_BEHAVIOUR_WORLDS=screens`: only the scenarios of these worlds. */
const only = process.env.KEHIKOT_BEHAVIOUR_WORLDS?.split(',').map((name) => name.trim()).filter(Boolean) ?? null

/** The world of the feature whose block is being declared; null outside one (the runner's own checks). */
let current: string | null = null
runFeatures({
  features,
  steps: STEPS,
  world: () => Promise.reject(new Error('a feature names the world it plays in: tag it @world:<name>')),
  worlds: WORLDS,
  runner: {
    /* Bun may run a block's body later than `describe` returns: the world is set around the body itself. */
    describe(name, body) {
      describe(name, () => {
        const was = current
        current = worldByFeature.get(name) ?? null
        try {
          body()
        } finally {
          current = was
        }
      })
    },
    test(name, run, timeout) {
      if (only && !(current !== null && only.includes(current))) return
      if (current !== null && BROWSER_WORLDS.has(current)) browserTest(name, run, SCREENS_MS)
      else test(name, run, timeout ?? SCENARIO_MS)
    },
  },
  timeout: SCENARIO_MS,
  useCases: {
    known: idsIn(readFileSync(join(HOST, 'docs/use-cases.md'), 'utf8')),
    uncovered: JSON.parse(readFileSync(join(HOST, 'behaviour/uncovered.json'), 'utf8')) as string[],
  },
  main: process.env.GITHUB_REF_NAME === 'main',
})
