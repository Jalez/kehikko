/** The sentences several features say: the starting tree, a restart, a kehikko of the project's. */
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import type { Host } from '../harness/host.ts'
import type { Agent, Person } from '../harness/screens.ts'
import { STARTING_TREE, makeStartingTree } from '../harness/world.ts'

/** What these sentences need of a world: a host, and the person and an agent speaking to it. */
interface AnyHost {
  host: Host
  person: Person
  agent: Agent
}

export const commonSteps = defineSteps<AnyHost>((define) => {
  /* Every world with a host: the quick tier's (`Kehikot.startingTree` is this) and the screens tier's. */
  define(`the project’s spaces are ${STARTING_TREE}`, (w) => makeStartingTree(w.agent, w.host.project))

  /* Wait for the modules too: a scenario that restarts goes on with what the modules say. */
  define('the app restarts', async (w) => {
    await w.host.restart()
    await w.person.modules()
  })

  define('the project has a kehikko "Review"', (w) => w.person.newKehikko('Review'))
})
