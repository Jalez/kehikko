/**
 * The world of `features/shown.feature`: Alpha's page in a frame, the host's own conversation with it, and the host's
 * own routes; only the frame is a stand-in that keeps what it is told.
 */
import { MESSAGE, PRESS_PASS_PATH, PROTOCOL, SHOWN_ITEM } from 'kehikot-module-protocol'

import { toWireContext } from '../../src/host/context.ts'
import { Conversation } from '../../src/host/conversation.ts'
import { JSON_HEADERS } from './screens.ts'
import { Kehikot } from './world.ts'

export const ALPHA = 'kehikot.alpha'

export class Showing extends Kehikot {
  told: Record<string, unknown>[] = []
  conversation: Conversation | null = null

  /** Alpha's page in a frame, greeted and answered, with this host's page minting its passes. */
  open(): void {
    const contentWindow = { postMessage: (message: unknown) => void this.told.push(message as Record<string, unknown>) } as unknown as Window
    const mintShown = async (module: string) => {
      const response = await this.host.fetch(PRESS_PASS_PATH, { method: 'POST', headers: { ...JSON_HEADERS, origin: this.host.pageOrigin }, body: JSON.stringify({ module, item: SHOWN_ITEM }) })
      const said = (await response.json()) as { pass?: string }
      return said.pass ?? null
    }
    const quiet = { ready: () => {}, silent: () => {}, fault: () => {}, height: () => {}, filters: () => {}, clearable: () => {}, refreshable: () => {}, header: () => {} }
    this.conversation = new Conversation({ contentWindow }, ALPHA, null, async () => ({}) as never, quiet, { name: 'Alpha', mintShown })
    this.conversation.sendVisible(false)
    this.conversation.greet(toWireContext({ epic: null, project: null }, 'dark'))
    this.conversation.receive({ source: contentWindow, origin: 'null', data: { type: MESSAGE.READY, id: ALPHA, protocol: PROTOCOL } })
  }

  /** What Alpha's page was last told about being on screen, once it has been told. */
  async lastShown(): Promise<Record<string, unknown>> {
    for (let at = 0; at < 100; at++) {
      const last = this.told.filter((one) => one.type === MESSAGE.VISIBLE).at(-1)
      if (last?.visible === true) return last
      await Bun.sleep(20)
    }
    throw new Error('Alpha was never told it is shown.')
  }

  /** What the host says of a pass when a work queue asks it: spent by the asking. */
  async vouch(pass: unknown): Promise<Record<string, unknown>> {
    return (await this.host.fetch(`${PRESS_PASS_PATH}?pass=${encodeURIComponent(String(pass))}`)).json() as Promise<Record<string, unknown>>
  }

  override async end(): Promise<void> {
    this.conversation?.close()
    await super.end()
  }
}


/** A fresh host with Alpha's page beside it. */
export const shown = (scenario: string): Promise<Showing> => Kehikot.openAs(Showing, scenario)
