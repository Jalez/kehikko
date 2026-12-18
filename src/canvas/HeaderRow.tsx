import { LoaderCircle, TriangleAlert } from 'lucide-react'
import type { MutableRefObject, ReactNode } from 'react'
import {
  DropdownMenuCheckboxItem,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@/components/ui/dropdown-menu.tsx'
import { optionSections, type HeaderItem, type HeaderMenu, type HeaderOption, type PressValue } from 'kehikot-module-protocol'
import { nested, staysOpen, type Closing, type ModuleMenu, type Pressed } from '@/shared/header.ts'
import { HEADER_ICONS, ItemIcon } from './HeaderIcons.tsx'

/*
 * A module menu's rows: every declared item drawn as its kind, in the menu a
 * trigger opens (`Menu` in `HeaderMenus.tsx`) and in the sections of the "⋯".
 */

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
  press(item: HeaderItem, value?: PressValue, then?: (came: Pressed) => void): void
  /** How the menu that is open came to close, for `focusAfter`. Written by a press and by `useOpen`. */
  closing: MutableRefObject<Closing>
  /** Hand the keyboard to the module's page. */
  keyboard(): void
}

/** A module menu's groups and rows, as one trigger's menu draws them and as a section of the "⋯". */
export function MenuGroups({ menu, alone: single, rows }: { menu: ModuleMenu; alone: boolean; rows: Pressable }) {
  return (
    <>
      {menu.groups.map((group, at) => (
        <DropdownMenuGroup key={group.name ?? ''} data-group={group.name ?? undefined}>
          {at > 0 ? <DropdownMenuSeparator /> : null}
          {group.name ? (
            <DropdownMenuLabel className="text-muted-foreground truncate py-1 text-[11px] font-normal" title={group.name} data-group-label>
              {group.name}
            </DropdownMenuLabel>
          ) : null}
          {group.items.map((item, nth) => {
            const before = group.items[nth - 1]
            return (
              <div key={item.id} className="contents">
                {/* A list of options drawn in the menu is fenced off from
                    its neighbours: a toggle straight after Source / PDF
                    reads as a third thing the pane could be. */}
                {before && (listed(before, single) || listed(item, single)) ? <DropdownMenuSeparator /> : null}
                <Row item={item} alone={single} rows={rows} slot={slotted(menu)} />
              </div>
            )
          })}
        </DropdownMenuGroup>
      ))}
    </>
  )
}

/**
 * Whether the runs of a menu keep a column for an icon: when any of them has
 * one to draw, or is saying it is busy or failed there. A run without one
 * then starts its words where the others do; a menu where none has one keeps
 * no column at all.
 */
function slotted(menu: ModuleMenu): boolean {
  return menu.groups.some((group) =>
    group.items.some(
      (item) => item.kind === 'run' && (item.state !== 'idle' || (item.icon !== undefined && HEADER_ICONS.has(item.icon))),
    ),
  )
}

/** Whether an item is drawn as its label and a list of options under it, in the menu itself. */
function listed(item: HeaderItem, alone: boolean): boolean {
  return (item.kind === 'switch' || item.kind === 'go') && !nested(item, alone)
}

/** The sentence a refused press came back with, under the row it was about. */
function Why({ item, rows }: { item: HeaderItem; rows: Pressable }) {
  const said = rows.said
  if (!said || said.item !== item.id || said.tone !== 'refused') return null
  return (
    <span className="text-destructive text-[10px] leading-tight font-normal whitespace-normal" data-why={item.id}>
      {said.text}
    </span>
  )
}

/** A label on one line, cut with an ellipsis, whole in its title. */
function Cut({ children, className = '' }: { children: string; className?: string }) {
  return (
    <span className={`shrink-0 whitespace-nowrap ${className}`} title={children}>
      {children}
    </span>
  )
}

export const ROW = 'cursor-default text-xs'

/** One declared item, drawn as its kind. */
function Row({ item, alone, rows, slot }: { item: HeaderItem; alone: boolean; rows: Pressable; slot: boolean }) {
  const waiting = rows.pending.includes(item.id)

  if (item.kind === 'toggle') {
    return (
      <DropdownMenuCheckboxItem
        className={ROW}
        checked={item.checked}
        disabled={waiting}
        data-item={item.id}
        /* The state WANTED, not "flip": a press delivered twice changes nothing. */
        onCheckedChange={(checked) => rows.press(item, checked === true)}
        onSelect={(event) => event.preventDefault()}
      >
        {/* No icon on a toggle: its tick stands where one would be, and a row
            with both starts its words further right than the row above it. */}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <Cut className="flex-1">{item.label}</Cut>
            {item.shortcut ? <DropdownMenuShortcut className="text-[10px]">{item.shortcut}</DropdownMenuShortcut> : null}
          </span>
          <Why item={item} rows={rows} />
        </span>
      </DropdownMenuCheckboxItem>
    )
  }

  if (item.kind === 'run') {
    const armed = rows.armed === item.id
    const busy = item.state === 'busy'
    return (
      <DropdownMenuItem
        /* A reason is read by hovering the row it is on, so a disabled row
           keeps the pointer; Radix still does not select it. */
        className={`${ROW} data-[disabled]:pointer-events-auto`}
        variant={armed ? 'destructive' : 'default'}
        disabled={item.disabled !== null || busy || waiting}
        title={item.disabled ?? (item.state === 'failed' ? item.result : undefined) ?? undefined}
        data-item={item.id}
        data-armed={armed ? 'true' : undefined}
        data-state-run={item.state}
        onSelect={(event) => {
          if (item.confirm && !armed) {
            /* Kept open: the second press answers what the row just became. */
            event.preventDefault()
            rows.arm(item)
            return
          }
          rows.press(item)
        }}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            {busy ? (
              <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-label="running" />
            ) : item.state === 'failed' ? (
              <TriangleAlert className="text-destructive size-3.5" aria-label="failed" />
            ) : item.icon !== undefined && HEADER_ICONS.has(item.icon) ? (
              <ItemIcon name={item.icon} />
            ) : slot ? (
              <span className="size-3.5 shrink-0" aria-hidden />
            ) : null}
            <Cut className="flex-1">{item.label}</Cut>
            {item.result ? (
              <>
                {/* A separator for whoever reads the text rather than looks:
                    "Run unit — passed", not "Run unitpassed". */}
                <span className="sr-only"> — </span>
                <span
                  className={`max-w-28 shrink-0 truncate text-[10px] ${item.state === 'failed' ? 'text-destructive' : 'text-muted-foreground'}`}
                  title={item.result}
                  data-result
                >
                  {item.result}
                </span>
              </>
            ) : null}
            {item.shortcut ? <DropdownMenuShortcut className="text-[10px]">{item.shortcut}</DropdownMenuShortcut> : null}
          </span>
          {armed ? (
            <span className="text-[10px] leading-tight font-medium whitespace-normal">Press again to confirm.</span>
          ) : item.disabled ? (
            <span className="text-[10px] leading-tight whitespace-normal" data-reason>
              {item.disabled}
            </span>
          ) : null}
          <Why item={item} rows={rows} />
        </span>
      </DropdownMenuItem>
    )
  }

  /* A switch and a go item are both a list of options under the item's own
     label; a switch has one of them on, and a go item holds nothing. Since
     protocol 2.68.0 an option may name a `group`, a heading it is drawn under
     (`optionSections` is the rule: a heading wherever the group changes, a
     rule before every run after the first), and a `detail`, a quieter second
     line. Both are a stranger's strings: drawn as text, cut, whole in a title. */
  const optionText = (option: HeaderOption) =>
    option.detail ? (
      <span className="flex min-w-0 flex-1 flex-col" title={`${option.label}\n${option.detail}`}>
        <Cut>{option.label}</Cut>
        <span className="text-muted-foreground truncate text-[10px] leading-tight" data-option-detail>
          {option.detail}
        </span>
      </span>
    ) : (
      <Cut className="flex-1">{option.label}</Cut>
    )
  const sectioned = (draw: (option: HeaderOption) => ReactNode) =>
    optionSections(item.options).map((section, at) => (
      <DropdownMenuGroup key={`${at}:${section.group ?? ''}`} data-option-group={section.group ?? undefined}>
        {at > 0 ? <DropdownMenuSeparator /> : null}
        {section.group ? (
          <DropdownMenuLabel className="text-muted-foreground truncate py-1 text-[11px] font-normal" title={section.group} data-option-group-label>
            {section.group}
          </DropdownMenuLabel>
        ) : null}
        {section.options.map(draw)}
      </DropdownMenuGroup>
    ))
  const options =
    item.kind === 'switch' ? (
      /* The press is each row's own, not the group's "value changed": the
         option a switch is ALREADY on is pressed like any other — "show the
         PDF" again is how somebody asks to be taken back to it — and whether
         that changes anything is the module's to say. */
      <DropdownMenuRadioGroup value={item.value}>
        {sectioned((option) => (
          <DropdownMenuRadioItem
            key={option.id}
            value={option.id}
            className={ROW}
            disabled={waiting}
            data-item={item.id}
            data-option={option.id}
            onSelect={(event) => {
              if (staysOpen(item.kind)) event.preventDefault()
              rows.press(item, option.id)
            }}
          >
            {optionText(option)}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    ) : (
      sectioned((option) => (
        <DropdownMenuItem
          key={option.id}
          className={ROW}
          disabled={waiting}
          data-item={item.id}
          data-option={option.id}
          onSelect={() => rows.press(item, option.id)}
        >
          {optionText(option)}
        </DropdownMenuItem>
      ))
    )

  if (nested(item, alone)) {
    const on = item.kind === 'switch' ? item.options.find((option) => option.id === item.value)?.label : undefined
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger className={ROW} data-item={item.id} data-nested="true">
          <ItemIcon name={item.icon} />
          <Cut className="flex-1">{item.label}</Cut>
          {on ? <span className="text-muted-foreground max-w-24 shrink-0 truncate text-[10px]">{on}</span> : null}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="max-w-64 min-w-40">{options}</DropdownMenuSubContent>
      </DropdownMenuSub>
    )
  }

  return (
    <>
      <DropdownMenuLabel className="flex min-w-0 flex-col py-1 text-[11px] font-normal" data-item-label={item.id}>
        <span className="flex min-w-0 items-center gap-1.5">
          <ItemIcon name={item.icon} />
          <Cut>{item.label}</Cut>
        </span>
        <Why item={item} rows={rows} />
      </DropdownMenuLabel>
      {options}
    </>
  )
}
