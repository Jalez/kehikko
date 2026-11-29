/**
 * What each module last declared for its container's footer, held by the page.
 *
 * `kehikot.footer` (protocol 2.38.0) is the header's grammar at the bottom
 * edge: a module says what its status row shows — a line of text, a count, a
 * meter — and offers — a run, a toggle, a switch, a jump — and the host draws
 * it as one row in the header's look (`canvas/FooterBar.tsx`). The module owns
 * every piece of state; the page holds the latest list per module and nothing
 * else. Every RULE about that row is in this file, so it can be tested
 * without a browser: what is drawn at a width (`footerRow`), whether a press
 * may be sent (`footerPressing`), and what an agent may press
 * (`agentFooterRefusal`), and what a field shows and does with a key
 * (`fieldShows`, `fieldKey`).
 *
 * ## When it goes
 *
 * As the header: with the document that declared it. `[]` is a module taking
 * its footer away, and draws no row, exactly as a module that never declared
 * one draws none — there is no empty footer.
 *
 * ## Folded
 *
 * A folded container is its header and nothing else: no body and no footer.
 * A status row for a page nobody can see is a row of numbers about nothing,
 * and a button in it a press with no visible effect. The footer comes back
 * with the body on unfold, as the module declared it last.
 */

import {
  FOOTER_ICONS_BELOW,
  FOOTER_MERGE_BELOW,
  footerLayout,
  footerPressRefusal,
  inputFooterItem,
  pressableFooterItem,
  type FooterItem,
  type FooterLayout,
  type HeaderItem,
  type PressableFooterItem,
} from 'kehikot-module-protocol'

import { agentStanding, notStanding, type Pressed, type Pressing } from './header.ts'

/** The latest footer by module id. */
export type Footers = Readonly<Record<string, readonly FooterItem[]>>

export const NO_FOOTERS: Footers = {}

/** What a module that has declared nothing is drawn with: no row at all. */
export const NO_FOOTER: readonly FooterItem[] = []

/** The footers after one module declared: its list replaced whole, never merged. Same object when nothing changed. */
export function footerDeclared(held: Footers, id: string, items: readonly FooterItem[]): Footers {
  const was = held[id]
  if (was && JSON.stringify(was) === JSON.stringify(items)) return held
  return { ...held, [id]: items }
}

/**
 * The footers posted to the server (`POST /host/headers`, as `[id, items][]` JSON) without what
 * their readouts say: a `text` item's words, a `meter`'s value, words and level, and either one's
 * tooltip. What is left is everything `press_item` judges and `read_canvas` lists as an offer —
 * which items there are, of which kind, and every pressable item whole.
 *
 * A module with a live readout (a call rate, a load, a context count) re-declares its footer every
 * second or so, and each re-declaration was a posting of the whole open kehikko's headers and
 * footers (some 12 kB), once a second, all day. Compared by this, a change to readouts alone waits
 * (`readoutsWait`); every other change is posted at once.
 */
export function footerShape(footed: string): string {
  const parsed = JSON.parse(footed) as [string, FooterItem[]][]
  return JSON.stringify(
    parsed.map(([id, items]) => [
      id,
      items.map((item) => {
        if (item.kind === 'text') {
          const { text: _text, level: _level, tooltip: _tooltip, ...rest } = item
          return rest
        }
        if (item.kind === 'meter') {
          const { text: _text, value: _value, level: _level, tooltip: _tooltip, ...rest } = item
          return rest
        }
        return item
      }),
    ]),
  )
}

/** How often a change to footer readouts alone is told to the server: what `read_canvas` says of a readout is at most this old. */
export const READOUTS_POSTED_EVERY_MS = 15_000

/**
 * How long to wait before posting a change, in ms; 0 is now. Only a change to readouts alone (the
 * same `footerShape` as last posted) waits, until `READOUTS_POSTED_EVERY_MS` after the last posting.
 */
export function readoutsWait(sameShape: boolean, sincePostedMs: number): number {
  if (!sameShape) return 0
  return Math.max(0, READOUTS_POSTED_EVERY_MS - sincePostedMs)
}

/**
 * The containers that have a footer, as one word that changes only when that set does. What a
 * container is told it is covered by needs whether it has a footer, never what the footer says, so
 * the framings are not made again each time a readout ticks.
 */
export function footedIds(held: Footers): string {
  return Object.keys(held)
    .filter((id) => (held[id]?.length ?? 0) > 0)
    .sort()
    .join('\n')
}

/** The footers without one module's: its document is gone, and so is what it declared. */
export function footerWithdrawn(held: Footers, id: string): Footers {
  if (!Object.hasOwn(held, id)) return held
  const { [id]: _gone, ...rest } = held
  return rest
}

/**
 * Whether a container draws a footer row at all: only for a module that
 * declared at least one item, whose page is the thing showing, on a container
 * that is not folded — or is folded to two rows, its header and its footer
 * (`foldRows: 2`, `shared/rows.ts`). Anything else draws nothing — never an
 * empty row. `folded` is how the fold is drawn: `false` or `0` open, `1` (or
 * `true`) to the header alone, `2` to header and footer.
 */
export function drawsFooter(items: readonly FooterItem[], showingPage: boolean, folded: boolean | 0 | 1 | 2): boolean {
  return footerRowDrawn(items.length > 0, showingPage, folded)
}

/** `drawsFooter`, from whether the module declared any item: all a container needs to read of its footer to lay itself out. */
export function footerRowDrawn(declared: boolean, showingPage: boolean, folded: boolean | 0 | 1 | 2): boolean {
  return declared && showingPage && (folded === false || folded === 0 || folded === 2)
}

/**
 * The row at a width: the protocol's `footerLayout`, the one rule every host
 * shares (one row; under 300 px optional items go and runs become icons;
 * under 220 px every pressable item is in one "⋯"), taken `steps` further
 * down when the row as drawn is crowded (`footerCrowded`). A run is drawn as its
 * icon only when it HAS one this host draws; one without keeps its words,
 * cut with an ellipsis like any text.
 */
export function footerRow(items: readonly FooterItem[], width: number | null, steps = 0): FooterLayout {
  const row = footerLayout(items, width)
  /* Measured, as the header's name room is (`headerFit.ts`): the protocol's widths say how far a
     row MAY be drawn; what a module put in it decides whether that fits. Each step down is the
     next narrower layout, so a crowded 400-pixel row is drawn as the 280-pixel one, then as the
     200-pixel one — never overlapping, never a second row. */
  const ladder: FooterLayout['mode'][] = ['words', 'icons', 'merged']
  const at = Math.min(ladder.length - 1, ladder.indexOf(row.mode) + Math.max(0, steps))
  const mode = ladder[at]
  if (mode === row.mode) return row
  return footerLayout(items, mode === 'icons' ? FOOTER_ICONS_BELOW - 1 : FOOTER_MERGE_BELOW - 1)
}

/** The most steps down a footer takes: words to icons to one "⋯". */
export const FOOTER_STEPS = 2

/** Whether a drawn row is crowded: the row, or any group in it, is wider inside than the room it has. */
export function footerCrowded(boxes: readonly { scrollWidth: number; clientWidth: number }[]): boolean {
  return boxes.some((box) => box.scrollWidth > box.clientWidth + 1)
}

/* ------------------------------------------------------------------ *
 * A field (protocol 2.46.0)
 * ------------------------------------------------------------------ */

/**
 * The text a field shows: what the person typed while they have typed and not
 * yet left or submitted, otherwise the module's `value` as declared last. A
 * new `value` never replaces a draft; leaving the field drops the draft.
 */
export function fieldShows(value: string, draft: string | null): string {
  return draft ?? value
}

/**
 * What a key in a field does: Enter submits the text, Escape puts the
 * module's `value` back, and every other key types. Enter while an input
 * method is still composing a character is the composition's, not a submit.
 */
export function fieldKey(key: string, composing = false): 'submit' | 'revert' | 'type' {
  if (composing) return 'type'
  if (key === 'Enter') return 'submit'
  return key === 'Escape' ? 'revert' : 'type'
}

/* ------------------------------------------------------------------ *
 * A press
 * ------------------------------------------------------------------ */

/**
 * Send one press on a footer item, if the footer as it is declared NOW can
 * take it. The header's `pressing`, judged by `footerPressRefusal` (a text or
 * a meter cannot be pressed), and sent with `place: 'footer'` so the module
 * judges it against its footer and not its header.
 */
export async function footerPressing(
  items: readonly FooterItem[],
  press: Pressing,
  name: string,
  send: (press: Pressing) => Promise<Pressed> | null,
): Promise<Pressed> {
  const refusal = footerPressRefusal(items, press)
  if (refusal) return { ok: false, why: refusal }
  const asked = send({ ...press, place: 'footer' })
  if (!asked) return { ok: false, why: notStanding(name) }
  const said = await asked
  return said.ok || said.why ? said : { ok: false, why: `${name} did not take that, and did not say why.` }
}

/* ------------------------------------------------------------------ *
 * An agent's press
 * ------------------------------------------------------------------ */

/** The footer's items an agent may press: the pressable ones marked for agents, and the fields marked for them (2.46.0). */
export function agentFooterPressable(items: readonly FooterItem[]): string[] {
  return items
    .filter((item) => (pressableFooterItem(item) && agentStanding(item as unknown as HeaderItem) === 'agents') || (inputFooterItem(item) && item.agents))
    .map((item) => item.id)
}

/**
 * Why an agent's press on a footer item is refused, or `null` when it may be
 * sent. The header's three cases (`agents`, `tool`, the person's), in the
 * header's words, with "footer" for "header"; a text or a meter is refused by
 * saying it only says something.
 */
export function agentFooterRefusal(items: readonly FooterItem[], press: Pressing, module: string): string | null {
  const item = items.find((one) => one.id === press.item)
  const may = agentFooterPressable(items)
  const offered = may.length
    ? `What an agent may press in ${module}'s footer: ${may.join(', ')}.`
    : `Nothing in ${module}'s footer is for an agent to press.`
  if (!item) return `${module} has no "${shown(press.item)}" in its footer now. ${offered}`
  if (inputFooterItem(item)) {
    if (!item.agents) return `"${item.id}" is the person's: ${module} has not marked it for agents. ${offered}`
    if (press.text === undefined) return `"${item.id}" in ${module}'s footer is a field: give the text to submit as text. ${offered}`
    return footerPressRefusal(items, press)
  }
  if (!pressableFooterItem(item)) return `"${item.id}" in ${module}'s footer only says something; it cannot be pressed. ${offered}`
  const standing = agentStanding(item as unknown as HeaderItem)
  if (standing === 'tool') {
    return (
      `"${item.id}" is not pressed through this door: ${module}'s own MCP door has the tool ${item.tool}, which does `
      + `the same thing. Call ${item.tool} there. ${offered}`
    )
  }
  if (item.kind === 'run' && item.confirm) {
    return `"${item.id}" takes a person's second press to confirm it, so an agent does not press it. Ask the person. ${offered}`
  }
  if (standing === 'person') return `"${item.id}" is the person's: ${module} has not marked it for agents. ${offered}`
  return footerPressRefusal(items, press)
}

/** A footer item that can be pressed, narrowed. */
export type FooterPressable = PressableFooterItem

function shown(id: string): string {
  return id.length > 64 ? `${id.slice(0, 64)}…` : id
}
