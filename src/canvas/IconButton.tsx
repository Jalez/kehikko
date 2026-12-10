import { Slot } from '@radix-ui/react-slot'
import type { ComponentProps, ReactNode } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { Hint } from './Hint.tsx'

/**
 * A button that is only an icon: the ONE way the host page draws one. Its words are required (`label`) and are the
 * same in both places a person meets them: its tooltip (`Hint`, which opens on focus as well as hover) and its
 * accessible name (`aria-label`). An icon with no words is a guess; this makes the guess impossible to ship. A test
 * fails on an icon-only button drawn any other way (`test/icon-buttons.test.tsx`).
 *
 *  - `about`: more than the name, when the name alone would not say enough ("filtered: two of five kinds"). The
 *    tooltip says it after the name, and a screen reader hears it as the button's description.
 *  - `shortcut`: the key that does the same, said in the tooltip after the name ("Next match (Enter)").
 *  - `quiet` and `said`: the header's tooltip that stays down when a menu gives focus back, and that holds a sentence
 *    a press left (`Hint`).
 *  - Disabled, it still shows its words: a disabled button gets no pointer events, so the tooltip goes on a wrapper.
 *  - `look="bare"`: a plain button with only the classes it is given, for a row's small press that is drawn by its
 *    row rather than as a shadcn button. `asChild` hands all of it to the one element given, bare too: a row's
 *    small press inside a menu item stays a span (`RowPencil` in `Menu.tsx` says why).
 *
 * Everything else a `Button` takes passes through, so it stands as the trigger of a popover or a menu (`asChild` on
 * the trigger hands its props and ref to this, and this to the button). `size` defaults to `icon`; a smaller one is a
 * `className` (`size-6`), as before.
 */
export function IconButton({
  label,
  about,
  shortcut,
  side,
  align,
  quiet,
  said,
  variant = 'ghost',
  size = 'icon',
  type = 'button',
  asChild,
  look = 'button',
  disabled,
  ...rest
}: Omit<ComponentProps<typeof Button>, 'aria-label' | 'title' | 'aria-description'> & {
  /** What it does, in words: its tooltip and its accessible name. */
  label: string
  look?: 'button' | 'bare'
  about?: string
  shortcut?: string
  side?: ComponentProps<typeof Hint>['side']
  align?: ComponentProps<typeof Hint>['align']
  quiet?: ComponentProps<typeof Hint>['quiet']
  said?: ComponentProps<typeof Hint>['said']
}) {
  const words: ReactNode = (
    <>
      {label}
      {shortcut ? ` (${shortcut})` : null}
      {about ? <span className="mt-0.5 block opacity-80">{about}</span> : null}
    </>
  )
  const named = { 'aria-label': label, 'aria-description': about }
  const button = asChild ? (
    <Slot {...named} {...rest} />
  ) : look === 'bare' ? (
    <button type={type} disabled={disabled} {...named} {...rest} />
  ) : (
    <Button type={type} variant={variant} size={size} disabled={disabled} {...named} {...rest} />
  )
  return (
    <Hint label={words} side={side} align={align} quiet={quiet} said={said} className="max-w-[min(16rem,calc(100vw-1rem))]">
      {disabled ? <span className="inline-flex shrink-0">{button}</span> : button}
    </Hint>
  )
}
