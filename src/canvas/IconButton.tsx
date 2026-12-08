import type { ComponentProps } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { Hint } from './Hint.tsx'

/**
 * A button that is only an icon: the ONE way the host page draws one. Its words are required (`label`) and said
 * twice, the same: as its tooltip (`Hint`, which opens on focus as well as hover) and as its accessible name
 * (`aria-label`). An icon with no words is a guess; this makes the guess impossible to ship. A test fails on an
 * icon-sized `Button` drawn anywhere else (`test/icon-buttons.test.ts`).
 *
 * Everything else a `Button` takes passes through, so it can stand as the trigger of a popover or a menu
 * (`asChild` on the trigger hands its props and ref to this, and this to the button). `size` defaults to `icon`;
 * a smaller one is a `className` (`size-6`), as before.
 */
export function IconButton({
  label,
  side,
  align,
  variant = 'ghost',
  size = 'icon',
  type = 'button',
  ...rest
}: Omit<ComponentProps<typeof Button>, 'aria-label' | 'title'> & {
  /** What it does, in words: its tooltip and its accessible name. */
  label: string
  side?: ComponentProps<typeof Hint>['side']
  align?: ComponentProps<typeof Hint>['align']
}) {
  return (
    <Hint label={label} side={side} align={align}>
      <Button type={type} variant={variant} size={size} aria-label={label} {...rest} />
    </Hint>
  )
}
