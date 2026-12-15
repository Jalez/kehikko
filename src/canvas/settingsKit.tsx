import { AlertTriangle } from 'lucide-react'
import { useEffect, useId, useState, type ComponentProps, type HTMLAttributes, type ReactNode } from 'react'

import { Card } from '@/components/ui/card.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Label } from '@/components/ui/label.tsx'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select.tsx'
import { Switch } from '@/components/ui/switch.tsx'
import { cn } from '@/lib/utils'
import type { IconLike } from './SettingsWindow.tsx'

/**
 * The pieces every settings page is made of, whichever scope it is in — the app's, a project's, a kehikko's, a
 * module's — so they all look and work the same: a section's heading, a sub-section, the summary card, a box of
 * rows, and a row with its label and one line about it on the left and its control on the right (a switch, a
 * choice, a whole number), and the line that says something went wrong. One window (`SettingsWindow`), and these in
 * it; a page builds no row of its own.
 */

type Data = { [key: `data-${string}`]: string | number | boolean | undefined }

/** A section's heading, and one line about it. */
export function Heading({ id, lead, children }: { id: string; lead: string; children: ReactNode }) {
  return (
    <header className="min-w-0 space-y-1 pr-16">
      <h3 id={`settings-${id}`} className="text-base font-semibold">
        {children}
      </h3>
      <p className="text-muted-foreground text-xs leading-relaxed">{lead}</p>
    </header>
  )
}

/** A part of a section, under its own small heading. */
export function SubSection({ title, children, className, ...attrs }: { title: string; children: ReactNode } & Omit<HTMLAttributes<HTMLElement>, 'title'> & Data) {
  return (
    <section className={cn('min-w-0 space-y-2', className)} {...attrs}>
      <h4 className="text-sm font-medium">{title}</h4>
      {children}
    </section>
  )
}

/** The small card at the top of a section: what is so now. */
export function Summary({ icon: Icon, title, children }: { icon: IconLike; title: string; children: ReactNode }) {
  return (
    <Card className="gap-0 rounded-lg px-4 py-3 shadow-none">
      <div className="flex min-w-0 items-start gap-3">
        <span className="bg-muted text-muted-foreground flex size-8 shrink-0 items-center justify-center rounded-md" aria-hidden>
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-muted-foreground mb-0.5 text-[11px] font-medium tracking-wide uppercase">{title}</p>
          {children}
        </div>
      </div>
    </Card>
  )
}

/** A group of rows in one bordered box, a hairline between each. */
export function Rows({ children, className, ...attrs }: { children: ReactNode; className?: string } & Data) {
  return (
    <div className={cn('divide-y rounded-lg border px-4', className)} {...attrs}>
      {children}
    </div>
  )
}

/** What a row is, whatever its control. */
interface RowLook {
  label: ReactNode
  description?: ReactNode
  disabled?: boolean
  /** Tighter, and its label smaller: a row in a list of many. */
  compact?: boolean
  /** What else the row's element carries: a settings target to be lit (`TARGET_ATTR`), a class for its light. */
  attrs?: HTMLAttributes<HTMLDivElement> & Data
}

/** One setting: its label and one line about it on the left, its control on the right. */
/* Under 300 pixels the control goes under its words, so a number field never runs past the window (#700's shots). */
function SettingLine({ label, description, disabled, compact = false, attrs, control }: RowLook & { control(id: string, about: string | undefined, named: string): ReactNode }) {
  const id = useId()
  const about = description ? `${id}-about` : undefined
  /* The label's own id, for a control a <label for> does not reach in every reader: a switch is a button. */
  const named = `${id}-label`
  const { className, ...rest } = attrs ?? {}
  return (
    <div className={cn('flex min-w-0 items-start justify-between gap-4 max-[300px]:flex-col max-[300px]:gap-2', compact ? 'py-2.5' : 'py-3.5', className)} data-disabled={disabled ? 'true' : undefined} {...rest}>
      <div className={cn('min-w-0 space-y-1', disabled && 'opacity-60')}>
        <Label id={named} htmlFor={id} className={cn('leading-snug', compact ? 'text-xs font-normal' : 'text-sm')}>
          {label}
        </Label>
        {description ? (
          <p id={about} className="text-muted-foreground text-xs leading-relaxed">
            {description}
          </p>
        ) : null}
      </div>
      {control(id, about, named)}
    </div>
  )
}

/** A setting that is on or off. */
export function SwitchRow({ checked, onChange, switchAttrs, ...look }: RowLook & { checked: boolean; onChange(on: boolean): void; switchAttrs?: Data }) {
  return (
    <SettingLine
      {...look}
      control={(id, about, named) => <Switch id={id} checked={checked} disabled={look.disabled} onCheckedChange={onChange} aria-labelledby={named} aria-describedby={about} className="mt-0.5" {...switchAttrs} />}
    />
  )
}

/** A setting that is one of a few choices, picked from a list. */
export function ChoiceRow<T extends string | number>({
  value,
  choices,
  onChange,
  name,
  width = 'w-44',
  ...look
}: RowLook & {
  value: T
  choices: readonly { value: T; said: string }[]
  onChange(next: T): void
  /** What the list is called to a screen reader, when its label alone would not say. */
  name?: string
  width?: string
}) {
  return (
    <SettingLine
      {...look}
      control={(id, about) => (
        <div className={cn('shrink-0', width)}>
          <NativeSelect
            id={id}
            aria-label={name}
            aria-describedby={about}
            disabled={look.disabled}
            value={String(value)}
            onChange={(event) => {
              const picked = choices.find((one) => String(one.value) === event.target.value)
              if (picked) onChange(picked.value)
            }}
          >
            {choices.map((one) => (
              <NativeSelectOption key={String(one.value)} value={String(one.value)}>
                {one.said}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
      )}
    />
  )
}

/** A setting that is a whole number, within bounds, and its unit after it. */
export function NumberRow({
  value,
  bounds,
  read,
  onChange,
  unit,
  inputAttrs,
  ...look
}: RowLook & { value: number; bounds: { min: number; max: number }; read(text: string): number | null; onChange(next: number): void; unit?: string; inputAttrs?: Data }) {
  return (
    <SettingLine
      {...look}
      control={(id, about) => (
        <div className="flex shrink-0 items-center gap-1.5">
          <WholeNumber id={id} value={value} bounds={bounds} read={read} onChange={onChange} aria-describedby={about} disabled={look.disabled} {...inputAttrs} />
          {unit ? <span className="text-muted-foreground text-xs">{unit}</span> : null}
        </div>
      )}
    />
  )
}

/** A whole number inside its own sentence ("At most [3] at work at once"), and one line about it under it. */
export function NumberInSentence({
  before,
  after,
  about,
  value,
  bounds,
  read,
  onChange,
  inputAttrs,
}: {
  before: ReactNode
  after: ReactNode
  about: ReactNode
  value: number
  bounds: { min: number; max: number }
  read(text: string): number | null
  onChange(next: number): void
  inputAttrs?: Data
}) {
  const id = useId()
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm">
        <span id={`${id}-before`}>{before}</span>
        <WholeNumber value={value} bounds={bounds} read={read} onChange={onChange} aria-labelledby={`${id}-before ${id}-after`} aria-describedby={`${id}-about`} {...inputAttrs} />
        <span id={`${id}-after`}>{after}</span>
      </div>
      <p id={`${id}-about`} className="text-muted-foreground text-xs leading-relaxed">
        {about}
      </p>
    </div>
  )
}

/**
 * A whole number the person types: theirs until Enter or until they leave it, then what `read` makes of it
 * (inside its bounds); what is no number goes back to what it was.
 */
export function WholeNumber({
  value,
  bounds,
  read,
  onChange,
  ...rest
}: { value: number; bounds: { min: number; max: number }; read(text: string): number | null; onChange(next: number): void } & Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'min' | 'max'>) {
  const [text, setText] = useState(String(value))
  useEffect(() => setText(String(value)), [value])
  const commit = () => {
    const next = read(text)
    if (next === null) return setText(String(value))
    setText(String(next))
    if (next !== value) onChange(next)
  }
  return (
    <Input
      {...rest}
      type="number"
      inputMode="numeric"
      min={bounds.min}
      max={bounds.max}
      step={1}
      value={text}
      className="h-8 w-16 text-right tabular-nums"
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
      }}
    />
  )
}

/** What went wrong, said where the setting is. */
export function SettingTrouble({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="border-destructive/40 bg-destructive/5 text-destructive flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed">
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0">{children}</span>
    </p>
  )
}
