import { LIMITS, meterSaid, type FooterItem, type HeaderItem, type InputFooterItem, type PressValue } from 'kehikot-module-protocol'
import { ChevronDown, LoaderCircle, OctagonAlert, TriangleAlert } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { carry } from '@/host/carry.ts'
import { FOOTER_STEPS, fieldKey, fieldShows, footerCrowded, footerRow, type FooterPressable } from '@/shared/footer.ts'
import type { FooterSource } from '@/host/footerStore.ts'
import { focusAfter, type Pressed, type Pressing } from '@/shared/header.ts'
import { focusIsInModule } from '@/host/headerFocus.ts'
import { DISARM_AFTER_MS } from './Clearing.tsx'
import { HEADER_ICONS, HeaderMenus, SAID_FOR_MS } from './HeaderMenus.tsx'
import { IconButton } from './IconButton.tsx'

/**
 * A module's declared footer (protocol 2.38.0), drawn as one row at the bottom
 * of its container in the header's look: the same 32-pixel height at rest
 * (`h-8`), the same card colour and border, the same 11–12 px words and 24 px
 * controls. `shared/footer.ts` holds every rule; this file draws.
 *
 * ## One row at every width
 *
 * The layout is the protocol's `footerLayout`, measured on this row's own
 * width (a container is resized one at a time; the window says nothing):
 * words at 300 px and over, the narrow row under 300 (optional items gone,
 * runs as their icons, meters without their label), one "⋯" under 220 with
 * every pressable item in it. The "⋯" is the header's own menu
 * (`HeaderMenus` in its merged mode), so a footer run arms, says a refusal
 * and hands the keyboard back exactly as a header run does.
 *
 * ## A module's words are text
 *
 * Text, labels, tooltips and results are a stranger's strings: text nodes,
 * never markup, never a link. An icon is a key in `HEADER_ICONS`. A level is
 * said with a mark and a word in the accessible name as well as a colour.
 *
 * ## A field (protocol 2.46.0)
 *
 * A real `<input>` whose text is the module's `value` until the person types.
 * What they type is theirs while the field has focus — a new `value` does not
 * replace it — and leaving the field without Enter shows `value` again. Enter
 * submits the text as a press; Escape puts `value` back. Every key typed in
 * it stays in it, so no chord of the host's fires from a field. The rules are
 * `fieldShows` and `fieldKey` in `shared/footer.ts`.
 */
/**
 * The row, reading its module's footer from where the page holds it (`FooterStore.source`): a
 * re-declared readout re-renders this row and nothing above it.
 */
export function SourcedFooterBar({ source, ...rest }: { source: FooterSource } & Omit<Parameters<typeof FooterBar>[0], 'items'>) {
  const items = useSyncExternalStore(source.subscribe, source.get)
  return <FooterBar items={items} {...rest} />
}

type FooterBarProps = {
  /** What the module last declared. Never empty here: `drawsFooter` decides whether this is drawn at all. */
  items: readonly FooterItem[]
  name: string
  /** Folded to two rows (`shared/rows.ts`): the row fills its half of the folded container, as dense as the header. */
  dense?: boolean
  /** Send one press on a footer item (`footerPressing`). */
  onPress(press: Pressing): Promise<Pressed>
  onKeyboard?(): void
}

function useFooterLayout({ items, onPress, onKeyboard, dense = false }: Pick<FooterBarProps, 'items' | 'onPress' | 'onKeyboard' | 'dense'>) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number | null>(null)
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const measure = () => setWidth((was) => {
      const now = element.offsetWidth || null
      return was === now ? was : now
    })
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const watching = new ResizeObserver(measure)
    watching.observe(element)
    return () => watching.disconnect()
  }, [])

  /* Steps down when what the module declared does not fit the room the widths allow: measured
     after each layout, before paint, and started over when the width or the items change. */
  const [steps, setSteps] = useState(0)
  const declaredAs = JSON.stringify(items)
  useLayoutEffect(() => setSteps(0), [width, declaredAs])
  const row = footerRow(items, width, steps)
  useLayoutEffect(() => {
    const element = box.current
    if (!element || steps >= FOOTER_STEPS) return
    const groups = [element, ...element.querySelectorAll<HTMLElement>('[data-footer-group]')]
    if (footerCrowded(groups)) setSteps((was) => Math.min(FOOTER_STEPS, was + 1))
  })
  const [said, setSaid] = useState<{ item: string; text: string } | null>(null)
  useEffect(() => {
    if (!said) return
    const timer = window.setTimeout(() => setSaid(null), SAID_FOR_MS)
    return () => window.clearTimeout(timer)
  }, [said])

  const press = (item: FooterPressable, value?: PressValue) => {
    /* Protocol 2.40.0: a run's copy or open is started here, in the person's click, before the press is sent. */
    void carry(item).then((carried) => onPress({ item: item.id, ...(value === undefined ? {} : { value }), ...(carried ? { carried } : {}) })).then((came) => {
      if (!came.ok) setSaid({ item: item.id, text: came.why })
      else if (item.kind === 'run' || item.kind === 'go') onKeyboard?.()
    })
  }

  /* A field's Enter: the typed text as a press. Taken, the keyboard goes to the module's page as after a
     header press (`focusAfter`); not taken, it stays in the field with the person's text and the reason. */
  const submit = (item: InputFooterItem, text: string): Promise<boolean> =>
    onPress({ item: item.id, text }).then((came) => {
      if (!came.ok) setSaid({ item: item.id, text: came.why })
      else if (focusAfter('pressed', focusIsInModule(document.activeElement)) === 'module') onKeyboard?.()
      return came.ok
    })

  const confirmation = useFooterConfirmation(row)
  const draw = (item: FooterItem) => (
    <FooterCell
      key={item.id}
      confirmation={confirmation}
      item={item}
      iconsOnly={row.iconsOnly}
      meterLabels={row.meterLabels}
      tight={row.mode === 'merged'}
      press={press}
      submit={submit}
      said={said?.item === item.id ? said.text : null}
    />
  )

  return { box, row, said, draw, dense }
}

export function FooterBar(props: FooterBarProps) {
  const { name, onPress, onKeyboard } = props
  const { box, row, said, draw, dense } = useFooterLayout(props)

  return (
    <div
      ref={box}
      role="toolbar"
      aria-label={`${name} footer`}
      data-footer-mode={row.mode}
      data-dense={dense ? 'true' : undefined}
      className={`container-footer bg-card pointer-events-auto flex min-w-0 items-center gap-2 overflow-hidden border-t px-2.5 text-[11px] select-none @max-[300px]/container:gap-1 ${dense ? 'h-full px-2' : 'h-8 shrink-0'}`}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden @max-[300px]/container:gap-1" data-footer-group="start">
        {row.start.map(draw)}
      </span>
      {row.center.length ? (
        <span className="flex min-w-0 shrink items-center justify-center gap-2 overflow-hidden" data-footer-group="center">
          {row.center.map(draw)}
        </span>
      ) : null}
      {row.end.length || row.overflow.length ? (
        <span className="flex min-w-0 shrink-0 items-center justify-end gap-1" data-footer-group="end">
          {row.end.map(draw)}
          {row.overflow.length ? (
            <span data-footer-overflow className="flex items-center">
              <HeaderMenus
                items={row.overflow as unknown as HeaderItem[]}
                name={name}
                mode="merged"
                pinned={false}
                onPress={(one) => onPress(one)}
                onKeyboard={onKeyboard}
              />
            </span>
          ) : null}
        </span>
      ) : null}
      {/* A refusal, said where the row has room for it, and in the live region for a reader. */}
      <span className="sr-only" role="status">{said?.text ?? ''}</span>
    </div>
  )
}

/** The mark that says a level besides its colour. */
function LevelMark({ level }: { level: 'normal' | 'warn' | 'critical' }) {
  if (level === 'critical') return <OctagonAlert className="text-destructive size-3 shrink-0" aria-hidden data-level="critical" />
  if (level === 'warn') return <TriangleAlert className="size-3 shrink-0 text-amber-800 dark:text-amber-400" aria-hidden data-level="warn" />
  return null
}

const LEVEL_WORD = { normal: '', warn: ' (warning)', critical: ' (critical)' } as const

type Run = Extract<FooterItem, { kind: 'run' }>

/** Only the unchanged button in the visible row can accept a second press. */
function useFooterConfirmation(row: ReturnType<typeof footerRow>) {
  const [armed, arm] = useState<Run | null>(null)
  const current = armed && [...row.start, ...row.center, ...row.end].find(item => item.id === armed.id)
  const valid = armed !== null && JSON.stringify(current) === JSON.stringify(armed)
  useEffect(() => {
    if (!armed) return
    if (!valid) {
      arm(null)
      return
    }
    const timer = window.setTimeout(() => arm(null), DISARM_AFTER_MS)
    return () => window.clearTimeout(timer)
  }, [armed, valid])
  return { armed: valid ? current : null, arm }
}

function FooterCell({
  confirmation,
  item,
  iconsOnly,
  meterLabels,
  tight,
  press,
  submit,
  said,
}: {
  confirmation: ReturnType<typeof useFooterConfirmation>
  item: FooterItem
  iconsOnly: boolean
  meterLabels: boolean
  /** The narrowest row, with nothing left to step down to: a meter's bar gives way after the text, its value last. */
  tight: boolean
  press(item: FooterPressable, value?: PressValue): void
  submit(item: InputFooterItem, text: string): Promise<boolean>
  said: string | null
}) {
  if (item.kind === 'text') return textCell(item, tight)

  if (item.kind === 'meter') return meterCell(item, tight, meterLabels)

  if (item.kind === 'run') return <FooterRun confirmation={confirmation} item={item} iconOnly={iconsOnly} press={press} said={said} />

  if (item.kind === 'input') return <FooterField item={item} submit={submit} said={said} />

  if (item.kind === 'toggle') {
    return (
      <IconButton
        size="default"
        label={item.label}
        about={said ?? (item.tooltip && item.tooltip !== item.label ? item.tooltip : undefined)}
        aria-pressed={item.checked}
        data-footer-item={item.id}
        data-footer-kind="toggle"
        className={`h-6 min-w-0 shrink cursor-default px-1.5 text-[11px] ${item.checked ? 'text-foreground bg-accent' : 'text-muted-foreground'}`}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={() => press(item, !item.checked)}
      >
        <Icon name={item.icon} />
        {iconsOnly && iconOf(item.icon) ? null : <span className="min-w-0 truncate">{item.label}</span>}
      </IconButton>
    )
  }

  /* A switch or a go: a small menu of its options. A switch says the option it is on. */
  const current = item.kind === 'switch' ? item.options.find((option) => option.id === item.value)?.label : undefined
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          type="button"
          data-footer-item={item.id}
          data-footer-kind={item.kind}
          title={said ?? item.tooltip ?? (current ? `${item.label}: ${current}` : item.label)}
          aria-label={current ? `${item.label}: ${current}` : item.label}
          className="text-muted-foreground hover:text-foreground h-6 min-w-0 shrink cursor-default gap-1 px-1.5 text-[11px]"
          onMouseDown={(event) => event.stopPropagation()}
        >
          <Icon name={item.icon} />
          <span className="min-w-0 truncate">{current ?? item.label}</span>
          <ChevronDown className="size-3 shrink-0" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="max-h-72 overflow-y-auto">
        {item.kind === 'switch' ? (
          <DropdownMenuRadioGroup value={item.value} onValueChange={(value) => press(item, value)}>
            {item.options.map((option) => (
              <DropdownMenuRadioItem key={option.id} value={option.id} className="text-xs">
                {option.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        ) : (
          item.options.map((option) => (
            <DropdownMenuItem key={option.id} className="text-xs" onSelect={() => press(item, option.id)}>
              {option.label}
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** A run as a button: words, or its icon alone in the narrow row; armed on the first press of a `confirm` run. */
function FooterRun({
  confirmation,
  item,
  iconOnly,
  press,
  said,
}: {
  confirmation: ReturnType<typeof useFooterConfirmation>
  item: Run
  iconOnly: boolean
  press(item: FooterPressable): void
  said: string | null
}) {
  const armed = confirmation.armed === item
  const busy = item.state === 'busy'
  const failed = item.state === 'failed'
  const inert = item.disabled !== null || busy
  const icon = iconOf(item.icon)
  const bare = iconOnly && icon !== undefined
  const hint =
    said
    ?? (armed
      ? `${item.label} — press again to confirm`
      : `${item.label}${item.disabled ? ` — ${item.disabled}` : busy ? ' — running' : failed ? ` — the last run failed${item.result ? `: ${item.result}` : ''}` : item.result ? ` — ${item.result}` : ''}${item.tooltip ? ` — ${item.tooltip}` : ''}`)
  /* Its tooltip after its name: what the hint adds to it. */
  const about = hint.startsWith(`${item.label} — `) ? hint.slice(item.label.length + 3) : hint === item.label ? undefined : hint
  let face: ReactNode = <Icon name={item.icon} />
  if (busy) face = <LoaderCircle className="size-3 motion-safe:animate-spin" aria-hidden />
  else if (failed) face = <TriangleAlert className="size-3" aria-hidden />
  return (
    <IconButton
      size="default"
      label={item.label}
      about={about}
      aria-disabled={inert || undefined}
      aria-busy={busy || undefined}
      data-footer-item={item.id}
      data-footer-kind="run"
      data-armed={armed ? 'true' : undefined}
      className={`h-6 min-w-0 shrink cursor-default gap-1 text-[11px] aria-disabled:hover:bg-transparent ${bare ? 'w-6 p-0' : 'px-1.5'} ${
        armed ? 'bg-destructive/15 text-destructive ring-destructive ring-1' : failed ? 'text-destructive' : 'text-muted-foreground hover:text-foreground'
      } ${item.disabled !== null ? 'opacity-50' : ''}`}
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (item.confirm && event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
      }}
      onClick={() => {
        if (inert) return
        if (item.confirm && !armed) {
          confirmation.arm(item)
          return
        }
        confirmation.arm(null)
        press(item)
      }}
    >
      {face}
      {bare ? null : <span className="min-w-0 truncate">{armed ? `${item.label}?` : item.label}</span>}
      {!bare && item.result && !armed ? <span className="text-muted-foreground hidden shrink-0 @min-[380px]/container:inline">{item.result}</span> : null}
    </IconButton>
  )
}

/**
 * A field (protocol 2.46.0): one line, the module's `value` until the person
 * types. Shrinks to nothing before it pushes the row; `grow` takes what the
 * group has left.
 */
function FooterField({
  item,
  submit,
  said,
}: {
  item: InputFooterItem
  submit(item: InputFooterItem, text: string): Promise<boolean>
  said: string | null
}) {
  /* What the person typed, or null while they have not: then the field shows the module's value. */
  const [draft, setDraft] = useState<string | null>(null)
  const shown = fieldShows(item.value, draft)
  return (
    <input
      type="text"
      data-footer-item={item.id}
      data-footer-kind="input"
      data-grow={item.grow ? 'true' : undefined}
      aria-label={item.label}
      aria-invalid={said ? true : undefined}
      placeholder={item.placeholder}
      title={said ?? item.tooltip ?? (shown || item.label)}
      value={shown}
      maxLength={LIMITS.FOOTER_INPUT}
      spellCheck={false}
      autoComplete="off"
      autoCapitalize="off"
      autoCorrect="off"
      enterKeyHint="go"
      className={`bg-background text-foreground placeholder:text-muted-foreground focus-visible:ring-ring h-6 min-w-0 rounded-sm border px-1.5 text-[11px] outline-none select-text focus-visible:ring-1 aria-invalid:border-destructive ${
        item.grow ? 'flex-1' : 'w-40 shrink'
      }`}
      onMouseDown={(event) => event.stopPropagation()}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => setDraft(null)}
      onKeyDown={(event) => {
        const act = fieldKey(event.key, event.nativeEvent.isComposing)
        /* Every key typed here is the field's: no chord of the host's, and nothing the canvas binds. */
        event.stopPropagation()
        if (act === 'type') return
        event.preventDefault()
        if (act === 'revert') return setDraft(null)
        const text = shown
        void submit(item, text).then((ok) => {
          if (ok) setDraft(null)
        })
      }}
    />
  )
}

function iconOf(name: string | undefined) {
  return name === undefined ? undefined : HEADER_ICONS.get(name)
}

function Icon({ name }: { name: string | undefined }) {
  const Drawn = iconOf(name)
  return Drawn ? <Drawn className="size-3 shrink-0" aria-hidden data-icon={name} /> : null
}

function meterCell(item: Extract<FooterItem, { kind: 'meter' }>, tight: boolean, meterLabels: boolean) {
  const value = meterSaid(item)
  const tone = item.level === 'critical' ? 'bg-destructive' : item.level === 'warn' ? 'bg-amber-500' : 'bg-primary/70'
  return (
    <span
      data-footer-item={item.id}
      data-footer-kind="meter"
      role="meter"
      aria-valuemin={0}
      aria-valuemax={1}
      aria-valuenow={item.value}
      aria-valuetext={`${value}${LEVEL_WORD[item.level]}`}
      aria-label={item.label}
      title={`${item.label}: ${value}${item.tooltip ? ` — ${item.tooltip}` : ''}`}
      /* Not shrunk while the row can step down: its parts are fixed, so a meter given less room spills over its
         neighbours, and the text gives way instead. In the narrowest row the text is gone first, and then its bar
         gives way, so the value is not cut. */
      className={`text-muted-foreground flex items-center gap-1 ${tight ? 'min-w-0 shrink overflow-hidden' : 'shrink-0'}`}
    >
      {meterLabels ? <span className="shrink-0">{item.label}</span> : null}
      <span data-meter-bar className={`bg-muted relative h-1.5 w-12 overflow-hidden rounded-full @max-[300px]/container:w-8 ${tight ? 'min-w-0 shrink' : 'shrink-0'}`} aria-hidden>
        <span className={`absolute inset-y-0 left-0 rounded-full ${tone}`} style={{ width: `${Math.round(item.value * 100)}%` }} />
      </span>
      <LevelMark level={item.level} />
      <span className="shrink-0 tabular-nums">{value}</span>
    </span>
  )
}

function textCell(item: Extract<FooterItem, { kind: 'text' }>, tight: boolean) {
  return (
    <span
      data-footer-item={item.id}
      data-footer-kind="text"
      title={item.tooltip ? `${item.text} — ${item.tooltip}` : item.text}
      aria-label={`${item.text}${LEVEL_WORD[item.level]}`}
      className={`flex min-w-0 items-center gap-1 ${tight ? 'shrink-[1000]' : ''} ${item.level === 'critical' ? 'text-destructive' : item.level === 'warn' ? 'text-foreground' : 'text-muted-foreground'}`}
    >
      <LevelMark level={item.level} />
      <span className="min-w-0 truncate">{item.text}</span>
    </span>
  )
}
