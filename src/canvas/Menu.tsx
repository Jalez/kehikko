import { Check, Pencil, Plus, X } from 'lucide-react'
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Hint } from './Hint.tsx'

/**
 * What the project and kehikko menus do to a row, beside the row itself (`MenuRow`, the one row every list of
 * the bar draws, the space picker's included).
 *
 * Each of them is a list in which the one you are on is a row like the others, marked by its eye, and the same
 * things done to a row: removed by an X in two presses (or Delete on the row, `removeKey`), its settings or rename
 * by F2, and made by an item at the end of the list. What stays in each menu is only what is particular to it:
 * what a row shows, what a save writes, and what its empty states say.
 */

/**
 * A row's remove, in two presses.
 *
 * The first press arms it and the X becomes a sentence naming what will
 * happen; the second does it. Armed rather than confirmed because `confirm()`
 * is unavailable inside a module frame, and the host should not be less
 * careful than its modules. Which row is armed is the menu's state, one at a
 * time — two armed destructive controls on one screen is a way to press the
 * wrong one — and the row's `onSelect` must ignore a press while it is armed,
 * which `armedSelect` does.
 *
 * `disabled` draws it flat rather than hiding it, with `why` as its tooltip: a
 * control that vanishes is one a person hunts for, and its absence explains
 * nothing.
 */
export function Remove({
  armed,
  label,
  question,
  disabled = false,
  why,
  onArm,
  onConfirm,
}: {
  armed: boolean
  /** What the X is called to a screen reader: "forget thesis". */
  label: string
  /** What the armed X says: "remove it?" */
  question: string
  disabled?: boolean
  /** The tooltip — why it is flat when disabled, what it does otherwise. */
  why?: string
  onArm(): void
  onConfirm(): void
}) {
  if (armed) {
    return (
      <button
        type="button"
        className={`text-destructive ${ARMED_HIT} shrink-0 text-[10px] font-medium`}
        onClick={(event) => {
          event.stopPropagation()
          onConfirm()
        }}
      >
        {question}
      </button>
    )
  }
  const words = removeWords({ label, why })
  const button = (
    <button
      type="button"
      aria-label={disabled && why ? why : label}
      disabled={disabled}
      className={`text-muted-foreground hover:text-destructive disabled:hover:text-muted-foreground ${HIT} shrink-0 disabled:opacity-40`}
      onClick={(event) => {
        event.stopPropagation()
        onArm()
      }}
    >
      <X className="size-3" />
    </button>
  )
  /* A disabled button gets no pointer events, so its tooltip would never
     open: the tooltip goes on a wrapper then. */
  return disabled ? (
    <Hint label={words}>
      <span className="inline-flex shrink-0">{button}</span>
    </Hint>
  ) : (
    <Hint label={words}>{button}</Hint>
  )
}

/**
 * The hit area of a small icon control: the glyph stays 12px and the row keeps
 * its height, while an invisible pseudo-element reaches 6px past it on every
 * side — 24 by 24 in all. `HIT_AREA` is what a test looks for.
 */
export const HIT_AREA = 'after:absolute after:-inset-1.5 after:content-[\'\']'
const HIT = `relative ${HIT_AREA}`
/** The armed question is text, 10px tall: reach 6px above and below, 4px to the sides. */
const ARMED_HIT = "relative after:absolute after:-inset-x-1 after:-inset-y-1.5 after:content-['']"

/** What a remove's tooltip says: the reason it is flat, what it does, or else its name. */
export function removeWords({ label, why }: { label: string; why?: string }): string {
  return why ?? label
}

/**
 * A row's `onSelect` that does nothing while the row's remove is armed, and
 * disarms otherwise. An armed row is asking a question, and answering it must
 * not also switch what is open; `preventDefault` keeps the menu open for the
 * answer.
 */
export function armedSelect(armed: boolean, disarm: () => void, select: () => void) {
  return (event: Event) => {
    if (armed) {
      event.preventDefault()
      return
    }
    disarm()
    select()
  }
}

/**
 * A row's `onKeyDown` that presses its remove on Delete (or Backspace): the first arms it, the second does it, as
 * the X's two presses. The X is a button inside a menu item, which the arrow keys pass over, so this is how the
 * keyboard reaches it, on every row alike — the one you are on too. A held key is one press.
 */
export function removeKey({ armed, disabled = false, onArm, onConfirm }: Pick<Parameters<typeof Remove>[0], 'armed' | 'disabled' | 'onArm' | 'onConfirm'>) {
  return (event: React.KeyboardEvent) => {
    if (event.key !== 'Delete' && event.key !== 'Backspace') return
    event.preventDefault()
    if (event.repeat || disabled) return
    if (armed) onConfirm()
    else onArm()
  }
}

/**
 * A row's `onKeyDown` that starts its rename on F2 — because the pencil cannot
 * be reached from the keyboard: inside a menu, Tab dismisses and the arrows
 * move between items, so a button that is not an item is a button for the
 * mouse only. F2 is what renames a thing in a file manager and in every editor
 * this host sits beside. The row needs `className="group/row"` for the pencil.
 */
export function renameKey(start: () => void) {
  return (event: React.KeyboardEvent) => {
    if (event.key !== 'F2') return
    event.preventDefault()
    start()
  }
}

/**
 * The pencil on a row, revealed when the row is hovered or focused rather than
 * drawn on every one of them.
 *
 * A span and not a button: this is inside a menu item, whose own click is what
 * picks the row, and a nested button would be a button inside a control that
 * already means something. The CLICK is stopped so that renaming does not also
 * switch.
 *
 * ## The pointerdown must NOT be stopped, and stopping it was a bug
 *
 * Radix's menu item keeps a ref saying whether the press STARTED on it, set
 * from its own `onPointerDown`, and on `pointerup` does
 * `if (!isPointerDownRef.current) event.currentTarget?.click()` — so a press
 * begun on one item and released over another activates the one released
 * over. Stopping `pointerdown` here kept the ref false, so the release
 * synthesised a click ON THE ITEM, which never passes through this span: the
 * row was picked and the menu closed. Letting pointerdown through is what lets
 * the real click land here, where stopping it keeps it off the item.
 */
export function RowPencil({ label, title, onStart }: { label: string; title: string; onStart(): void }) {
  return (
    <Hint label={title}>
      <span
        role="button"
        tabIndex={-1}
        aria-label={label}
        className={`text-muted-foreground hover:text-foreground pointer-events-auto ${HIT} shrink-0 opacity-0 group-hover/row:opacity-100 group-focus/row:opacity-100`}
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          onStart()
        }}
      >
        <Pencil className="size-3" />
      </span>
    </Hint>
  )
}

/**
 * A button on a row, like the pencil: revealed on hover or focus, its own
 * press and not the row's. The kehikko menu's gear is one (`Canvases.tsx`).
 */
export function RowButton({
  label,
  title,
  icon: Icon,
  onPress,
  ...data
}: {
  label: string
  title: string
  icon: ComponentType<{ className?: string }>
  onPress(): void
} & { [key: `data-${string}`]: string | number | undefined }) {
  return (
    <Hint label={title}>
      <span
        role="button"
        tabIndex={-1}
        aria-label={label}
        className={`text-muted-foreground hover:text-foreground pointer-events-auto ${HIT} shrink-0 opacity-0 group-hover/row:opacity-100 group-focus/row:opacity-100`}
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          onPress()
        }}
        {...data}
      >
        <Icon className="size-3" />
      </span>
    </Hint>
  )
}

/**
 * The open one, in a block of its own at the top of its menu: "Current
 * project", its name, and its own actions, over a separator.
 *
 * It used to be a checked row among the others, and a press meant for the row
 * beside it landed on it: nothing happened but the menu closing. So the block
 * is not a choice. It is a group and not an item — the arrow keys pass over it
 * to its actions, the pointer finds nothing to light up, and a press on it
 * neither does anything nor closes the menu. A screen reader hears its name
 * ("Current project: thesis") on the way into its actions, and the name itself
 * is marked `aria-current`.
 *
 * Left for the epic picker alone (`Epics.tsx`), which goes with it: the project and kehikko menus and the
 * space picker draw the one you are on as a row of their list, with its eye (`MenuRow`). So are
 * `CurrentAction` and `CurrentRemove`.
 */
export function CurrentPlace({
  label,
  name,
  said,
  marks,
  actions,
  after,
  onKeyDown,
}: {
  /** "Current project". */
  label: string
  /** What it is called, as drawn. */
  name: ReactNode
  /** What it is called, in words: for a screen reader, and whole on hover when there is no room for it. */
  said: string
  /** What its row showed beside its name: dots, counts, "moved or renamed". */
  marks?: ReactNode
  /** Its own actions: menu items in a menu (`CurrentAction`), buttons in a popover. */
  actions?: ReactNode
  /** Under the name: a form, or the sentence of a removal being asked about. */
  after?: ReactNode
  onKeyDown?(event: React.KeyboardEvent<HTMLDivElement>): void
}) {
  return (
    <>
      <div role="group" aria-label={`${label}: ${said}`} data-current-place="" className="cursor-default px-2 pt-1 pb-0.5 select-none" onKeyDown={onKeyDown}>
        <p className="text-muted-foreground text-[11px] leading-tight font-medium">{label}</p>
        <div className="flex min-h-6 items-center gap-2 text-sm">
          <Check aria-hidden className="text-muted-foreground size-3.5 shrink-0" />
          <span aria-current="true" title={said} className="min-w-0 flex-1 truncate font-medium">
            {name}
          </span>
          {marks}
          {actions ? <span className="flex shrink-0 items-center gap-0.5">{actions}</span> : null}
        </div>
        {after}
      </div>
      <DropdownMenuSeparator />
    </>
  )
}

/** One of the open one's own actions: an item of the menu, so the arrow keys reach it. */
export function CurrentAction({
  label,
  title,
  onPress,
  children,
  ...data
}: {
  label: string
  title: string
  onPress(): void
  children: ReactNode
} & { [key: `data-${string}`]: string | number | undefined }) {
  return (
    <Hint label={title}>
      <DropdownMenuItem aria-label={label} className="text-muted-foreground min-h-6 min-w-6 justify-center px-1 py-0 text-[11px]" onSelect={onPress} {...data}>
        {children}
      </DropdownMenuItem>
    </Hint>
  )
}

/**
 * The open one's remove: `Remove`'s two presses, as an item. Both presses keep
 * the menu open, as a row's do. Enter held down is one press — the repeats of
 * the key that armed it must not answer the question it asks.
 */
export function CurrentRemove({ armed, label, question, disabled = false, why, onArm, onConfirm }: Parameters<typeof Remove>[0]) {
  const item = (
    <DropdownMenuItem
      aria-label={armed ? `${label}: ${question}` : disabled && why ? why : label}
      disabled={disabled}
      className={`${armed ? 'text-destructive focus:text-destructive text-[10px] font-medium' : 'text-muted-foreground'} min-h-6 min-w-6 justify-center px-1 py-0`}
      onSelect={(event) => {
        event.preventDefault()
        if (armed) onConfirm()
        else onArm()
      }}
      onKeyDown={(event) => {
        if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
      }}
    >
      {armed ? question : <X className="size-3" />}
    </DropdownMenuItem>
  )
  return <Hint label={armed ? question : removeWords({ label, why })}>{disabled ? <span className="inline-flex shrink-0">{item}</span> : item}</Hint>
}

/** One line where the list would be, when there is nothing else to pick. */
export function NoOthers({ children }: { children: ReactNode }) {
  return (
    <p data-no-others="" className="text-muted-foreground px-2 py-1.5 text-xs">
      {children}
    </p>
  )
}

/**
 * The item at the end of a list that makes a new one, under a separator.
 *
 * At the end, because the list IS where a person goes when what they want is
 * not in it, and the answer belongs where the question was asked. `keepOpen`
 * for a form that takes the list's place rather than closing the menu.
 */
export function AddItem({
  icon,
  children,
  keepOpen = false,
  onAdd,
  tour,
}: {
  icon?: ReactNode
  children: ReactNode
  keepOpen?: boolean
  onAdd(): void
  /** What the guided tour finds it by (`data-tour`, `src/host/tour.ts`). */
  tour?: string
}) {
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        data-tour={tour}
        onSelect={(event) => {
          if (keepOpen) event.preventDefault()
          onAdd()
        }}
      >
        {icon ?? <Plus className="text-muted-foreground size-3 shrink-0" />}
        <span className="flex-1">{children}</span>
      </DropdownMenuItem>
    </>
  )
}

/**
 * A one-field rename form, in place of the list.
 *
 * ## The list is replaced rather than one row swapped
 *
 * A row that turned into a text field would be the smaller change and it does
 * not work: Radix moves focus to whatever item the pointer crosses, so drifting
 * the mouse one row while typing blurs the field and commits half a name. With
 * the list gone for the duration there is nothing to drift onto, and the form
 * has room for a sentence about what will and will not change.
 *
 * ## The keys stop here
 *
 * The menu around it reads keystrokes as typeahead and the canvas behind it
 * has its own keyboard — see `presses.ts` — and in a field `s` means `s`.
 * Enter saves, Escape abandons.
 *
 * ## A refusal leaves it standing
 *
 * `onSave` answers whether it was written. Nothing typed or nothing changed is
 * not a write and simply closes. A refusal keeps the form open with the typed
 * name still in it, and the reason — the server's own sentence — goes to the
 * error line, where every other refusal in this host goes.
 */
export function NameForm({
  heading,
  initial,
  label,
  placeholder,
  maxLength,
  note,
  onSave,
  onDone,
}: {
  heading: string
  initial: string
  /** What the field is called to a screen reader. */
  label: string
  placeholder?: string
  /** A courtesy stop. Whatever saves the name is what actually decides. */
  maxLength: number
  /** Said under the field: what this does not change. */
  note?: ReactNode
  onSave(name: string): Promise<boolean> | boolean
  onDone(): void
}) {
  const [draft, setDraft] = useState(initial)
  const [saving, setSaving] = useState(false)
  const field = useRef<HTMLInputElement>(null)

  /* Focused and selected on the way in: this form replaced a list the person
     had already reached, and a field without the caret in it is one they have
     to go and click. */
  useEffect(() => {
    field.current?.focus()
    field.current?.select()
  }, [])

  const commit = async () => {
    const name = draft.trim()
    if (!name || name === initial) {
      onDone()
      return
    }
    setSaving(true)
    const written = await onSave(name)
    setSaving(false)
    if (written) onDone()
  }

  return (
    <div
      className="px-2 py-1.5"
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter') void commit()
        if (event.key === 'Escape') onDone()
      }}
    >
      <p className="text-muted-foreground pb-1.5 text-xs font-medium">{heading}</p>
      <Input
        ref={field}
        value={draft}
        disabled={saving}
        onChange={(event) => setDraft(event.target.value)}
        aria-label={label}
        placeholder={placeholder}
        spellCheck={false}
        maxLength={maxLength}
        className="h-7 w-full text-xs"
      />
      {note ? <p className="text-muted-foreground pt-1.5 text-[11px] leading-snug">{note}</p> : null}
      <div className="flex justify-end gap-1 pt-2">
        <Button variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={onDone}>
          cancel
        </Button>
        <Button size="sm" className="h-6 px-2 text-xs" disabled={saving} onClick={() => void commit()}>
          {saving ? 'saving…' : 'save'}
        </Button>
      </div>
    </div>
  )
}
