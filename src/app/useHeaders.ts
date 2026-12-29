import { useCallback, useEffect, useMemo, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { SharedAddress, SharedLocation } from 'kehikot-module-protocol'
import type { PressNote } from '@/canvas/HeaderMenus.tsx'
import type { StorageViews } from '@/canvas/Storage.tsx'
import { answerPress, postHeaders, type PressOrder } from '@/host/canvasesClient.ts'
import { agentFooterRefusal, footerPressing, type Footers as HeldFooters } from '@/shared/footer.ts'
import type { FooterStore } from '@/host/footerStore.ts'
import { agentRefusal, NO_HEADER, pressing, pressingOption, wantsPressPass, type Headers, type Pressed, type Pressing } from '@/shared/header.ts'
import { mintPressPass } from '@/host/pressPassClient.ts'
import { PostingGate, postingKey } from '@/shared/headerPostings.ts'
import type { Presses } from '@/host/presses.ts'
import type { Presence } from '@/host/registry.ts'
import { storageViewOf } from '@/shared/storage.ts'

/** How long the page waits after a module's header changed before posting the whole map. */
const HEADERS_SETTLE_MS = 250

/*
 * A module's header and footer, as the page holds them: pressed by the person
 * or by an agent (`useHeaderPresses`), and said to the server so that
 * `read_canvas` and `press_item` can read them (`useHeaderPosting`). The rules
 * are `shared/header.ts` and `shared/footer.ts`; what is here is the page's half.
 *
 * Moved out of `App.tsx` as it was, in two hooks called where their parts
 * stood. An agent's press is still judged twice: by the server against what
 * the page posted (`server/page/headers.ts`), and here against what the frame
 * itself declared (`agentRefusal`, in `orderedRef`).
 */

export interface HeaderPressInputs {
  headers: Headers
  headersRef: { readonly current: Headers }
  footerStore: FooterStore
  presses: Presses
  byIdRef: { readonly current: ReadonlyMap<string, Presence> }
  /** The open kehikko as drawn, read at the moment of an agent's press. */
  openRef: { readonly current: { id: number; placements: readonly { i: string }[] } | null }
  setPressNotes: Dispatch<SetStateAction<Readonly<Record<string, PressNote>>>>
  /* Assigned here: an agent's `press_item`, handed to this page by the stream. */
  orderedRef: MutableRefObject<((order: PressOrder) => void) | null>
  /** A run was pressed in a module's header or footer, or text was submitted in its footer: its page may now hold or run something (`host/frameUse.ts`). */
  onUse?(id: string): void
  /** Mints the pass for a person's own press of a run (protocol 2.170.0). Tests pass their own. */
  mintPass?: typeof mintPressPass
}

/** Whether a press may leave something in the page: a run, or text submitted. A switch, a toggle and a jump leave a view. */
const leavesSomething = (items: readonly { id: string; kind: string }[], press: Pressing): boolean =>
  press.text !== undefined || items.some((item) => item.id === press.item && item.kind === 'run')

/** A press with the host's pass for the person's own press of a run (protocol 2.170.0); as it was otherwise. */
async function withPressPass(items: Parameters<typeof wantsPressPass>[0], press: Pressing, byPerson: boolean, mint: () => Promise<string | null>): Promise<Pressing> {
  if (!wantsPressPass(items, press, byPerson)) return press
  const pass = await mint()
  return pass ? { ...press, pass } : press
}

/** A press on a header or footer item, the person's or an agent's. It runs no effect. */
export function useHeaderPresses(inputs: HeaderPressInputs) {
  const { headers, headersRef, footerStore, presses, byIdRef, onUse, mintPass = mintPressPass } = inputs
  const onUseRef = useRef(onUse)
  onUseRef.current = onUse
  /**
   * A press of a module's header item. `byPerson`: the person's own click (the menus, a pinned run), never an agent's
   * `press_item`: then a run carries the host's one-time pass proving it was theirs (protocol 2.170.0).
   */
  const onPressItem = useCallback(
    async (id: string, press: Pressing, byPerson = false): Promise<Pressed> => {
      const items = headersRef.current[id] ?? NO_HEADER
      if (press.optionAction !== undefined || press.token !== undefined) {
        return pressingOption(() => headersRef.current[id] ?? NO_HEADER, press, byPerson,
          binding => mintPass(id, press.item, binding), byIdRef.current.get(id)?.name ?? id,
          one => {
            onUseRef.current?.(id)
            return presses.item(id, one)
          })
      }
      if (leavesSomething(items, press)) onUseRef.current?.(id)
      const sent = await withPressPass(items, press, byPerson, () => mintPass(id, press.item))
      return pressing(items, sent, byIdRef.current.get(id)?.name ?? id, (one) => presses.item(id, one))
    },
    [presses, mintPass],
  )
  /* A press on a footer item: the same road, judged against the footer and sent with `place: 'footer'`. */
  const onFooterPressItem = useCallback(
    (id: string, press: Pressing): Promise<Pressed> => {
      const items = footerStore.get(id)
      if (leavesSomething(items, press)) onUseRef.current?.(id)
      return footerPressing(items, press, byIdRef.current.get(id)?.name ?? id, (one) => presses.item(id, one))
    },
    [presses, footerStore],
  )

  /**
   * The modules on this kehikko that offer their own storage view (a header
   * switch or go with a `storage` option), for the Storage dialog, and the
   * press that opens one — the same press a person makes in its menu.
   */
  const storageViews = useMemo<StorageViews>(
    () => ({
      of: (module) => storageViewOf(headers[module]) !== null,
      open: (module) => {
        const press = storageViewOf(headersRef.current[module])
        return press ? onPressItem(module, press) : Promise.resolve({ ok: false, why: 'That module no longer offers a storage view here.' })
      },
    }),
    [headers, onPressItem],
  )

  const agentPressedAt = useAgentOrders(inputs, onPressItem, onFooterPressItem)
  return { onPressItem, onFooterPressItem, storageViews, agentPressedAt }
}

type PressItem = (id: string, press: Pressing) => Promise<Pressed>

function useAgentOrders(
  { orderedRef, openRef, footerStore, headersRef, setPressNotes }: HeaderPressInputs,
  onPressItem: PressItem,
  onFooterPressItem: PressItem,
) {
  /**
   * An agent's `press_item`, made by this page.
   *
   * The door is on the server and the module's frame is here, so the server
   * hands the press to the one page it chose (`server/page/headers.ts`) and waits
   * for this page's answer. It travels the same road as a person's press from
   * here on — `onPressItem` — after one more question the server has already
   * asked: may an agent press this at all (`agentRefusal`). Asked again here
   * because what the server judged is what this page POSTED, and what is held
   * here is what the frame itself declared: the only copy a module wrote.
   * Something that talked the server into believing an item was marked for
   * agents has still not got it pressed.
   *
   * Nothing about the arrangement is touched: no container is moved, folded,
   * selected or added by a press.
   */
  const made = useRef<string[]>([])
  /* When an agent's press was last handed to each module (protocol 2.28.0, `shared/navigate.ts`). */
  const agentPressedAt = useRef(new Map<string, number>())
  orderedRef.current = (order) => {
    /* A page mid-reconnect has two streams for a moment and hears an order on
       both. One press. */
    if (made.current.includes(order.id)) return
    made.current = [...made.current.slice(-31), order.id]
    void (async () => {
      const canvas = openRef.current
      const press: Pressing = { item: order.item, ...(order.value === undefined ? {} : { value: order.value }), ...(order.text === undefined ? {} : { text: order.text }) }
      /* Protocol 2.38.0: an order may be for an item of the module's footer, judged against what the frame declared for it. */
      const footer = order.place === 'footer'
      const items = footer ? footerStore.all()[order.module] : headersRef.current[order.module]
      const refused =
        !canvas || canvas.id !== order.kehikko
          ? `The page that was asked does not have kehikko ${order.kehikko} open any more, so nothing was pressed.`
          : !canvas.placements.some((placement) => placement.i === order.module)
            ? `${order.module} is not on kehikko ${order.kehikko} any more, so nothing was pressed.`
            : !items
              ? `${order.module} has declared no ${footer ? 'footer' : 'header'} on the page, so there is nothing to press.`
              : footer
                ? agentFooterRefusal(footerStore.get(order.module), press, order.module)
                : agentRefusal(headersRef.current[order.module] ?? NO_HEADER, press, order.module)
      /* Noted before the press reaches the module: what it asks next is an agent's doing, and may
         not switch project (`personsPressRefusal`). */
      if (!refused) agentPressedAt.current.set(order.module, Date.now())
      const came: Pressed = refused ? { ok: false, why: refused } : await (footer ? onFooterPressItem : onPressItem)(order.module, press)
      if (came.ok) {
        const found = items?.find((item) => item.id === order.item)
        const label = found && 'label' in found ? found.label : order.item
        setPressNotes((was) => ({
          ...was,
          [order.module]: { n: (was[order.module]?.n ?? 0) + 1, item: order.item, text: `an agent pressed ${label}` },
        }))
      }
      await answerPress(order.id, came)
    })()
  }

  return agentPressedAt
}

export interface HeaderPostingInputs {
  open: { placements: readonly { i: string }[] } | null
  openId: number | null
  headers: Headers
  footerStore: FooterStore
  /** The code location and the address on the open kehikko, by value. */
  codeAt: string
  addressAt: string
  /* Assigned here: say it all again, for a stream that reopened. */
  repostRef: MutableRefObject<(() => void) | null>
}

/** What is declared on the open kehikko, posted to the server a moment after it changes. */
export function useHeaderPosting({ open, openId, headers, footerStore, codeAt, addressAt, repostRef }: HeaderPostingInputs) {
  /**
   * What the modules on the open kehikko have declared, said to the server.
   *
   * So that `read_canvas` can list a container's header items and
   * `press_item` can refuse before anything is pressed. Only the open
   * kehikko's containers: a page loaded for the kehikko next door is declared
   * too, and is not what anybody is looking at. Posted whole whenever it
   * changes, and again when the stream reopens — a server that restarted
   * has forgotten it.
   */
  const declaredHere = useMemo(() => {
    if (!open) return null
    const on: [string, Headers[string]][] = []
    for (const placement of open.placements) {
      const items = headers[placement.i]
      if (items) on.push([placement.i, items])
    }
    return JSON.stringify(on)
  }, [open, headers])
  /* And their footers, posted with them (protocol 2.38.0): read from the store when posting, so a
     ticking readout costs this page no render (`host/footerStore.ts`). */
  const footedNow = useCallback((): string => {
    if (!open) return '[]'
    const held = footerStore.all()
    const on: [string, HeldFooters[string]][] = []
    for (const placement of open.placements) {
      const items = held[placement.i]
      if (items && items.length) on.push([placement.i, items])
    }
    return JSON.stringify(on)
  }, [open, footerStore])
  /* What this page last posted, by what the server uses of it: a posting is made only when that
     moved — never for a footer's readout alone — or when the stream reopened (`headerPostings.ts`). */
  const gate = useRef(new PostingGate()).current
  /** Post what is declared now, when it says something the server does not hold. */
  const postDeclared = useCallback((again = false): void => {
    if (openId === null || declaredHere === null) return
    const footedHere = footedNow()
    if (!gate.take(postingKey(openId, declaredHere, footedHere, codeAt, addressAt), again)) return
    void postHeaders(
      openId,
      Object.fromEntries(JSON.parse(declaredHere) as [string, Headers[string]][]),
      codeAt ? (JSON.parse(codeAt) as SharedLocation) : null,
      addressAt ? (JSON.parse(addressAt) as SharedAddress) : null,
      Object.fromEntries(JSON.parse(footedHere) as [string, HeldFooters[string]][]),
    )
  }, [openId, declaredHere, footedNow, codeAt, addressAt])
  /* A moment after the last change: the modules of a kehikko greet one after another, and each
     greeting is a change, but one posting of the whole map says all of them. */
  useEffect(() => {
    let later: ReturnType<typeof setTimeout> | null = null
    const post = () => {
      later = null
      postDeclared()
    }
    const soon = () => {
      if (later) clearTimeout(later)
      later = setTimeout(post, HEADERS_SETTLE_MS)
    }
    soon()
    /* A footer changing is a change too, told by the store rather than by a render. */
    const stop = footerStore.subscribe(soon)
    return () => {
      stop()
      if (later) clearTimeout(later)
    }
  }, [postDeclared, footerStore])
  repostRef.current = () => void postDeclared(true)
}
