import { Button } from '@/components/ui/button.tsx'
import { InlineName } from './InlineName.tsx'
import { Pencil } from 'lucide-react'
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { HeaderItem, HeaderOption } from 'kehikot-module-protocol'
import { DropdownMenuItem, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu.tsx'
import { Remove, removeKey, renameKey, RowButton, tabToRowButton } from './Menu.tsx'
import type { Pressable } from './HeaderPress.ts'

/** Replace the choice while editing so a submit never selects it. The parent
 * keys this component by the offered action and token, dropping stale drafts. */
export function OptionRow({ item, option, rows, children }: {
  item: HeaderItem
  option: HeaderOption
  rows: Pressable
  children: ReactNode
}) {
  const [mode, setMode] = useState<'edit' | 'delete' | null>(null)
  const [draft, setDraft] = useState(option.edit?.text ?? '')
  const row = useRef<HTMLDivElement>(null)
  const waiting = rows.pending.includes(item.id)
  const start = (action: 'edit' | 'delete') => {
    if (waiting) return
    rows.disarm()
    setMode(action)
  }
  const cancel = (restore = true) => {
    setMode(null)
    setDraft(option.edit?.text ?? '')
    if (restore) requestAnimationFrame(() => row.current?.focus())
  }
  const submit = () => {
    if (!mode || !option.token || waiting || (mode === 'edit' && !draft.trim())) return
    rows.press(item, option.id, came => {
      if (came.ok) cancel()
    }, { optionAction: mode, token: option.token, ...(mode === 'edit' ? { text: draft.trim() } : {}) })
  }
  if (mode) return <OptionForm {...{ mode, option, waiting, draft, setDraft, cancel, submit }} />
  const removal = {
    armed: false, disabled: waiting, onArm: () => start('delete'), onConfirm: submit,
  }
  const props = {
    ref: row,
    className: 'group/row cursor-default text-xs',
    disabled: waiting,
    'data-item': item.id,
    'data-option': option.id,
    'aria-keyshortcuts': [option.edit && 'F2', option.remove && 'Delete Backspace'].filter(Boolean).join(' ') || undefined,
    onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
      if (event.repeat || waiting) return
      if (option.edit) renameKey(() => start('edit'))(event)
      if (option.remove) removeKey(removal)(event)
      tabToRowButton('[data-edit-option],button')(event)
    },
    onSelect(event: Event) {
      if (item.kind === 'switch') event.preventDefault()
      rows.press(item, option.id)
    },
    children: <>
      {children}
      {option.edit && <RowButton label={`Edit ${option.label}`} icon={Pencil} shortcut="F2"
        data-edit-option="" onPress={() => start('edit')} />}
      {option.remove && <Remove {...removal} label={`Delete ${option.label}`}
        question={option.remove.confirm} />}
    </>,
  }
  return item.kind === 'switch'
    ? <DropdownMenuRadioItem {...props} value={option.id} />
    : <DropdownMenuItem {...props} />
}

// Radix listens on document capture, before the editor receives Escape.
export function keepOptionMenu(event: globalThis.KeyboardEvent) {
  if (event.target instanceof Element && event.target.closest('[data-option-form]')) event.preventDefault()
}

function OptionForm({ mode, option, waiting, draft, setDraft, cancel, submit }: {
  mode: 'edit' | 'delete'
  option: HeaderOption
  waiting: boolean
  draft: string
  setDraft(value: string): void
  cancel(restore?: boolean): void
  submit(): void
}) {
  const description = useId()
  return (
    <form data-option-form="" onKeyDownCapture={cycleTab} className="flex flex-wrap items-center gap-2 px-2 py-1 text-xs"
      aria-label={`${mode} ${option.label}`}
      onSubmit={event => { event.preventDefault(); submit() }}
      onBlur={event => {
        if (!waiting && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) cancel(false)
      }}
      onKeyDown={event => {
        event.stopPropagation()
        if (!waiting && event.key === 'Escape') cancel()
      }}>
      {mode === 'edit' ? <>
        <InlineName onEnter={submit} onEscape={() => { if (!waiting) cancel() }} aria-label={`Edit ${option.label}`} className="min-w-0 flex-1 h-6 px-1 text-xs"
          value={draft} maxLength={200} required readOnly={waiting} onFocus={event => event.target.select()}
          onChange={event => setDraft(event.target.value)} />
        <Button size="sm" variant="ghost" type="submit" aria-disabled={waiting} disabled={!draft.trim()}>Save</Button>
      </> : (
        <span id={description} role="alert" className="basis-full break-words">
          Delete {option.label}? {option.remove?.confirm}
        </span>
      )}
      <Button size="sm" variant="ghost" type="button" autoFocus={mode === 'delete'} disabled={waiting} onClick={() => cancel()}>Cancel</Button>
      {mode === 'delete' && <Button size="sm" variant="ghost" type="button" className="text-destructive" aria-describedby={description}
        aria-disabled={waiting} onClick={submit}>Delete</Button>}
    </form>
  )
}

function cycleTab(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key === 'Tab') {
    event.stopPropagation()
    event.preventDefault()
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('input,button:not(:disabled)')]
    const index = stops.indexOf(event.target as HTMLElement)
    stops[(index + (event.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus()
  }
}
