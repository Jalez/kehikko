import { useId, type KeyboardEvent } from 'react'
import { LIMITS, nodeAt, summaryRead, summaryRefusal, summaryWords, type SpaceNode } from 'kehikot-module-protocol'

import { Input } from '@/components/ui/input.tsx'
import { keyOf } from '@/shared/spaces.ts'
import type { NewSpaceKehikko, SpaceEditAsked } from './spaceEdits.ts'

/**
 * What the space picker's form for a new space takes beside its name, and the box that edits a space's summary: which
 * kehikko the new space starts with (`NewSpaceKehikkoSelect`), and what the space provides (`SummaryBox`, protocol
 * 2.159.0) — required for a new space, at most `LIMITS.SPACE_SUMMARY_WORDS` words, with a live count of them. The
 * check is the protocol's (`summaryRefusal`), the same one the server holds every way in to.
 */

/**
 * The choice of a new space's kehikko, as the select holds it: '' for its parent's (nothing is made), `new` for a new
 * empty one, `use:<key>`, `from:<key>`.
 */
export function newSpaceKehikkoOf(value: string): NewSpaceKehikko | undefined {
  if (value === NEW_EMPTY) return {}
  if (value.startsWith('use:')) return { use: value.slice(4) }
  if (value.startsWith('from:')) return { from: { kehikko: value.slice(5) } }
  return undefined
}

/** The select's value for a new empty kehikko. */
export const NEW_EMPTY = 'new'

/** A new space asked for: its parent, its name, what it provides, and its kehikko when one was chosen. */
export function createAsked(parent: string[], name: string, summary: string, choice: string): SpaceEditAsked {
  const kehikko = newSpaceKehikkoOf(choice)
  return { create: { parent, name, summary, ...(kehikko ? { kehikko } : {}) } }
}

/** What the picker's boxes are typing: a new space under a parent, a space's new name, or a space's summary. */
export type Naming = { parent: string[] } | { path: string[] } | { describe: string[] }

/** What the boxes are doing at one row (by `keyOf` its path): adding under it, renaming it, describing it, or nothing. */
export function namingAt(naming: Naming | null, key: string): 'add' | 'rename' | 'describe' | null {
  if (!naming) return null
  if ('parent' in naming) return keyOf(naming.parent) === key ? 'add' : null
  if ('path' in naming) return keyOf(naming.path) === key ? 'rename' : null
  return keyOf(naming.describe) === key ? 'describe' : null
}

/**
 * The edit the picker's boxes send: a new space (its name, and what it provides — required), a rename, or a summary.
 * The words saying why it cannot be sent yet, by the protocol's own check (`summaryRefusal`); null when no name is typed.
 */
export function namingAsked(naming: Naming, name: string, summary: string, choice: string): SpaceEditAsked | string | null {
  const said = name.trim()
  if ('describe' in naming) return summaryRefusal(summary) ?? { describe: { path: naming.describe, summary } }
  if (!said) return null
  if ('path' in naming) return { rename: { path: naming.path, name: said } }
  return summaryRefusal(summary) ?? createAsked(naming.parent, said, summary, choice)
}

/** A space's summary as the page's tree has it, '' for none (a space made before summaries). */
export function summaryOf(tree: readonly SpaceNode[], ids: readonly string[]): string {
  return summaryRead((nodeAt(tree, ids) as { summary?: unknown } | null)?.summary) ?? ''
}

/** What the count under a summary says: how many words of how many, and why it cannot be taken when it cannot. */
export function summaryCount(text: string): { words: number; over: boolean; said: string } {
  const words = summaryWords(text).length
  const over = words > LIMITS.SPACE_SUMMARY_WORDS
  return { words, over, said: over ? (summaryRefusal(text) ?? '') : `${words}/${LIMITS.SPACE_SUMMARY_WORDS} words` }
}

/** Keys in a box of the form: Enter sends, Escape closes, and nothing reaches the list underneath. */
function formKeys(onEnter: () => void, onEscape: () => void) {
  return (event: KeyboardEvent<HTMLElement>) => {
    event.stopPropagation()
    if (event.key === 'Enter') onEnter()
    if (event.key === 'Escape') onEscape()
  }
}

/**
 * What a space provides, typed: required, at most `LIMITS.SPACE_SUMMARY_WORDS` words. The count under it says how
 * many so far and, over the limit, the protocol's sentence, read out politely as it changes; the box is marked invalid.
 */
export function SummaryBox({
  value,
  label,
  autoFocus = false,
  onChange,
  onEnter,
  onEscape,
}: {
  value: string
  label: string
  autoFocus?: boolean
  onChange(value: string): void
  onEnter(): void
  onEscape(): void
}) {
  const countId = useId()
  const count = summaryCount(value)
  return (
    <div className="flex flex-col gap-0.5">
      <Input
        autoFocus={autoFocus}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={formKeys(onEnter, onEscape)}
        placeholder={`What it provides, in at most ${LIMITS.SPACE_SUMMARY_WORDS} words`}
        aria-label={label}
        aria-required
        aria-invalid={count.over || undefined}
        aria-describedby={countId}
        maxLength={LIMITS.SPACE_SUMMARY}
        data-space-summary=""
        className="h-6 text-xs"
      />
      <p id={countId} aria-live="polite" data-space-summary-count="" className={count.over ? 'text-destructive text-[11px]' : 'text-muted-foreground text-[11px] tabular-nums'}>
        {count.said}
      </p>
    </div>
  )
}

/**
 * Beside a new space's name: which kehikko it starts with — its parent's (the default: nothing is made), a new empty
 * one, one of the project's kehikot, or a new one made from one of them (`newSpaceKehikkoOf`).
 */
export function NewSpaceKehikkoSelect({
  value,
  kehikot,
  onChange,
  onEnter,
  onEscape,
}: {
  value: string
  kehikot: readonly { key: string; name: string }[]
  onChange(value: string): void
  onEnter(): void
  onEscape(): void
}) {
  return (
    <select
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={formKeys(onEnter, onEscape)}
      aria-label="the new space's kehikko"
      data-new-space-kehikko=""
      className="border-input bg-background h-6 rounded-md border px-1 text-xs"
    >
      <option value="">its kehikko: the parent space’s</option>
      <option value={NEW_EMPTY}>a new empty one</option>
      {kehikot.length ? (
        <>
          <optgroup label="use one of this project’s">
            {kehikot.map((one) => (
              <option key={`use:${one.key}`} value={`use:${one.key}`}>
                {one.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="a new one made from">
            {kehikot.map((one) => (
              <option key={`from:${one.key}`} value={`from:${one.key}`}>
                a copy of {one.name}
              </option>
            ))}
          </optgroup>
        </>
      ) : null}
    </select>
  )
}
