import type { MutableRefObject } from 'react'
import type { HeaderItem, HeaderMenu, PressValue } from 'kehikot-module-protocol'
import type { Closing, Pressed } from '@/shared/header.ts'

/** Something to say on a trigger for a moment: a refusal's reason, or that an agent pressed. */
export interface Said {
  /** Which item it is about, so the row can say it too while its menu is open. */
  item: string
  menu: HeaderMenu
  text: string
  tone: 'refused' | 'noted'
}

/** What every row needs from the menus it is in. */
export interface Pressable {
  armed: string | null
  pending: readonly string[]
  said: Said | null
  arm(item: HeaderItem): void
  disarm(): void
  press(item: HeaderItem, value?: PressValue, then?: (came: Pressed) => void, action?: { optionAction: 'edit' | 'delete'; token: string; text?: string }): void
  /** How the menu that is open came to close, for `focusAfter`. Written by a press and by `useOpen`. */
  closing: MutableRefObject<Closing>
  /** Hand the keyboard to the module's page. */
  keyboard(): void
}
