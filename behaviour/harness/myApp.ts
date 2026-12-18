/** The world of `@world:my-app`: the usual world, with an app of mine in the project. */
import { ConnectedApp } from './connectedApp.ts'
import type { InboxItem } from './screens.ts'
import { Kehikot } from './world.ts'

/** The usual world, with an app of mine in the project. */
export class WithMyApp extends Kehikot {
  app!: ConnectedApp

  /** An Inbox item whose words hold these, once it is there: an app's error arrives on its own time. */
  async arrived(words: string): Promise<InboxItem> {
    const until = Date.now() + 10_000
    while (Date.now() < until) {
      const found = (await this.person.inbox().items()).find((one) => one.label.includes(words))
      if (found) return found
      await Bun.sleep(50)
    }
    throw new Error(`nothing in the Inbox says "${words}"`)
  }

  override async end(): Promise<void> {
    await this.app?.stop()
    await super.end()
  }
}

export const withMyApp = (scenario: string): Promise<WithMyApp> => Kehikot.openAs(WithMyApp, scenario)
