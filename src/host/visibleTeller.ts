/**
 * What a frame's page is told of being on screen (`kehikot.visible`, protocol 2.45.0): a change once, and once again
 * after every greeting. Since 2.199.0 a showing carries a one-time pass proving the person showed the page
 * (`SHOWN_ITEM`), minted through this host's own page route, one per showing: the page is told once the pass is here,
 * or without one when none is minted, and not at all when it was hidden or shown again meanwhile. Hiding carries none.
 */
import { MESSAGE, PROTOCOL } from 'kehikot-module-protocol'

/** Mints the person's pass for showing `module`; null when this host would not mint one. */
export type MintShown = (module: string) => Promise<string | null>

export class VisibleTeller {
  private told: boolean | null = null
  /** Counts the showings told: a pass that arrives after a later one is dropped. */
  private showings = 0

  constructor(
    private readonly module: string,
    private readonly post: (message: { type: string; protocol: number; visible: boolean; pass?: string }) => void,
    private readonly mint: MintShown | null,
    private readonly closed: () => boolean,
  ) {}

  /** Tells `visible` if the page was not told it yet; `again` after a greeting, whatever it was told before. */
  tell(visible: boolean, again = false): void {
    if (again) this.told = null
    if (this.told === visible) return
    this.told = visible
    const showing = ++this.showings
    if (!visible || !this.mint) return this.post({ type: MESSAGE.VISIBLE, protocol: PROTOCOL, visible })
    void this.mint(this.module)
      .catch(() => null)
      .then((pass) => {
        if (this.closed() || this.showings !== showing) return
        this.post({ type: MESSAGE.VISIBLE, protocol: PROTOCOL, visible: true, ...(pass ? { pass } : {}) })
      })
  }
}
