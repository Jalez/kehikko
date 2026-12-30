import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu'
import { CheckIcon, ChevronRightIcon, CircleIcon } from 'lucide-react'
import * as React from 'react'

import { cn } from '@/lib/utils'
import { focusIsInFrame, useCloseOnFrameBlur } from '@/lib/menus'

/**
 * shadcn's dropdown menu (new-york), whole: checkbox items, a radio group,
 * sub-menus and the shortcut slot beside the plain items the host's own menus
 * were already made of.
 *
 * It was a trimmed copy until a module's header had to be drawn with it
 * (`canvas/HeaderMenus.tsx`): a switch is a radio group, a toggle is a
 * checkbox item, and a list of forty sections is a sub-menu. `DropdownMenuCheck`
 * is the one part that is this host's and not shadcn's — the tick the older
 * menus draw by hand on a plain item — and it stays for them.
 *
 * Two more things are this host's. A checkbox item draws its BOX whether or
 * not it is ticked: without one, an unticked toggle is a plain row, and beside
 * radio rows that show a dot it reads as an action. And a menu keeps
 * `EDGE_GAP` pixels from the window's edge: a container at the left of the
 * window is narrower than its menus, and a menu pushed back into view by
 * Radix's collision handling otherwise lands flush against the edge.
 *
 * And the root closes the menu when the window loses focus to a module's
 * page (`useCloseOnFrameBlur`, `src/lib/menus.ts`): a press inside a frame is
 * no pointerdown this document ever sees, so the outside-press rule cannot
 * fire — the window's `blur` is what arrives.
 */

/** How far a menu stays from the edge of the window when it has to be moved to fit. */
export const EDGE_GAP = 8

function DropdownMenu({ open, defaultOpen, onOpenChange, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  /* The root holds the open state itself, so the one hook can close the menu
     on that blur whether the caller controls `open` or not. */
  const [inner, setInner] = React.useState(defaultOpen ?? false)
  const isOpen = open ?? inner
  const change = React.useCallback(
    (next: boolean) => {
      if (open === undefined) setInner(next)
      onOpenChange?.(next)
    },
    [open, onOpenChange],
  )
  const close = React.useCallback(() => change(false), [change])
  useCloseOnFrameBlur(isOpen, close)
  return <DropdownMenuPrimitive.Root data-slot="dropdown-menu" open={isOpen} onOpenChange={change} {...props} />
}

function DropdownMenuPortal({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Portal>) {
  return <DropdownMenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />
}

function DropdownMenuTrigger({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  return <DropdownMenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />
}

/**
 * A menu the guided tour shut (`shutMenu` in `src/canvas/Tour.ts`, after a
 * step was done inside it) gives focus back to nobody: on its trigger the
 * focus would raise the trigger's tooltip under the tour's next step.
 */
function shutByTheTour(): boolean {
  const html = typeof document === 'undefined' ? null : document.documentElement
  if (!html?.hasAttribute('data-tour-shut')) return false
  html.removeAttribute('data-tour-shut')
  return true
}

// Radix clicks an item on pointerup if it missed pointerdown. A nested
// button's click handler is too late to stop that. Remember the gesture on
// the menu so replacing an option or its confirmation cannot redirect it.
function useRowActionGestures() {
  const action = React.useRef<number | null>(null)
  const suppressRowClick = React.useRef(false)
  function control(event: React.SyntheticEvent) {
    return event.target instanceof Element && event.target.closest('button,[role="button"],form')
  }
  return {
    onPointerDownCapture(event: React.PointerEvent) {
      suppressRowClick.current = false
      action.current = control(event) ? event.pointerId : null
    },
    onPointerUpCapture(event: React.PointerEvent) {
      suppressRowClick.current = !!control(event) || action.current === event.pointerId
      if (suppressRowClick.current) event.preventDefault()
      action.current = null
    },
    // A press and release on different children can click their common
    // ancestor. Keep native button clicks and keyboard activation intact.
    onClickCapture(event: React.MouseEvent) {
      if (suppressRowClick.current && event.detail > 0 && !control(event)) event.preventDefault()
      suppressRowClick.current = false
    },
    onPointerCancelCapture() {
      action.current = null
    },
  }
}

function DropdownMenuContent({
  className,
  sideOffset = 4,
  collisionPadding = EDGE_GAP,
  onCloseAutoFocus,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        {...useRowActionGestures()}
        data-slot="dropdown-menu-content"
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          'bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-[8rem] origin-(--radix-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-md border p-1 shadow-md',
          className,
        )}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          if (shutByTheTour()) event.preventDefault()
          /* Focus has left for a module's page: the trigger does not take the keyboard back out of it — the `focusAfter` rule in `shared/header.ts`. */
          if (focusIsInFrame(document)) event.preventDefault()
        }}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  )
}

function DropdownMenuGroup({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Group>) {
  return <DropdownMenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />
}

function DropdownMenuItem({
  className,
  inset,
  variant = 'default',
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  inset?: boolean
  variant?: 'default' | 'destructive'
}) {
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(
        "focus:bg-accent focus:text-accent-foreground data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 data-[variant=destructive]:focus:text-destructive [&_svg:not([class*='size-'])]:size-4 relative flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[inset]:pl-8 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className,
      )}
      {...props}
    />
  )
}

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem>) {
  return (
    <DropdownMenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      className={cn(
        "focus:bg-accent focus:text-accent-foreground [&_svg:not([class*='size-'])]:size-4 relative flex cursor-default select-none items-center gap-2 rounded-sm py-1.5 pr-2 pl-8 text-sm outline-hidden data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className,
      )}
      checked={checked}
      {...props}
    >
      {/* The box is always drawn and the tick only when checked: see the note at the top. */}
      <span
        data-slot="dropdown-menu-checkbox-box"
        className="border-muted-foreground/60 pointer-events-none absolute left-2 flex size-3.5 items-center justify-center rounded-[3px] border"
      >
        <DropdownMenuPrimitive.ItemIndicator>
          <CheckIcon className="size-3" strokeWidth={3} />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  )
}

function DropdownMenuRadioGroup({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>) {
  return <DropdownMenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />
}

function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem>) {
  return (
    <DropdownMenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      className={cn(
        "focus:bg-accent focus:text-accent-foreground [&_svg:not([class*='size-'])]:size-4 relative flex cursor-default select-none items-center gap-2 rounded-sm py-1.5 pr-2 pl-8 text-sm outline-hidden data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className,
      )}
      {...props}
    >
      <span className="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          <CircleIcon className="size-2 fill-current" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.RadioItem>
  )
}

/** The tick the host's older menus draw by hand on a plain item. Not shadcn's. */
function DropdownMenuCheck({ checked }: { checked: boolean }) {
  return (
    <span className="flex size-4 shrink-0 items-center justify-center">
      {checked ? <CheckIcon className="size-4" /> : null}
    </span>
  )
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label> & { inset?: boolean }) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={cn('text-muted-foreground px-2 py-1.5 text-xs font-medium data-[inset]:pl-8', className)}
      {...props}
    />
  )
}

function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn('bg-border -mx-1 my-1 h-px', className)}
      {...props}
    />
  )
}

function DropdownMenuShortcut({ className, ...props }: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn('text-muted-foreground ml-auto text-xs tracking-widest', className)}
      {...props}
    />
  )
}

function DropdownMenuSub({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  return <DropdownMenuPrimitive.Sub data-slot="dropdown-menu-sub" {...props} />
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger> & { inset?: boolean }) {
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset}
      className={cn(
        "focus:bg-accent focus:text-accent-foreground data-[state=open]:bg-accent data-[state=open]:text-accent-foreground [&_svg:not([class*='size-'])]:size-4 flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-hidden data-[inset]:pl-8 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon className="text-muted-foreground ml-auto size-4" />
    </DropdownMenuPrimitive.SubTrigger>
  )
}

function DropdownMenuSubContent({
  className,
  collisionPadding = EDGE_GAP,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  return (
    /* In a portal, which shadcn leaves to the caller: every container on this
       canvas clips (`overflow-hidden`), and a sub-menu drawn inside the menu's
       own scrolling box would be cut off at its edge. */
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.SubContent
        {...useRowActionGestures()}
        data-slot="dropdown-menu-sub-content"
        collisionPadding={collisionPadding}
        className={cn(
          'bg-popover text-popover-foreground data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-[8rem] origin-(--radix-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-md border p-1 shadow-lg',
          className,
        )}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  )
}

export {
  DropdownMenu,
  DropdownMenuCheck,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
}
