import { Pencil } from 'lucide-react'
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { HeaderItem, HeaderOption } from 'kehikot-module-protocol'
import { DropdownMenuItem, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu.tsx'
import { Remove, renameKey, RowButton, tabToRowButton } from './Menu.tsx'
import type { Pressable } from './HeaderRow.tsx'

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
  const description = useId()
  const waiting = rows.pending.includes(item.id)
  const start = (action: 'edit' | 'delete') => {
    if (waiting) return
    rows.disarm()
    setMode(action)
  }
  const cancel = () => {
    setMode(null)
    setDraft(option.edit?.text ?? '')
    requestAnimationFrame(() => row.current?.focus())
  }
  const submit = () => {
    if (!mode || !option.token || waiting || (mode === 'edit' && !draft.trim())) return
    rows.press(item, option.id, came => {
      if (came.ok) cancel()
    }, { optionAction: mode, token: option.token, ...(mode === 'edit' ? { text: draft.trim() } : {}) })
  }
  if (mode) {
    return (
      <form className="flex flex-wrap items-center gap-2 px-2 py-1 text-xs"
        aria-label={`${mode} ${option.label}`}
        onSubmit={event => { event.preventDefault(); submit() }}
        onBlur={event => {
          if (!waiting && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setMode(null)
        }}
        onKeyDown={event => {
          event.stopPropagation()
          if (event.key === 'Escape') cancel()
          if (event.key === 'Tab') {
            event.preventDefault()
            const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('input,button:not(:disabled)')]
            const index = stops.indexOf(event.target as HTMLElement)
            stops[(index + (event.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus()
          }
        }}>
        {mode === 'edit' ? <>
          <input autoFocus aria-label={`Edit ${option.label}`} className="min-w-0 flex-1 border px-1"
            value={draft} maxLength={200} required readOnly={waiting} onFocus={event => event.target.select()}
            onChange={event => setDraft(event.target.value)} />
          <button type="submit" disabled={waiting || !draft.trim()}>Save</button>
        </> : (
          <span id={description} role="alert" className="basis-full break-words">
            Delete {option.label}? {option.remove?.confirm}
          </span>
        )}
        <button type="button" autoFocus={mode === 'delete'} onClick={cancel}>Cancel</button>
        {mode === 'delete' && <button type="button" className="text-destructive" aria-describedby={description}
          disabled={waiting} onClick={submit}>Delete</button>}
      </form>
    )
  }
  const props = {
    ref: row,
    className: 'group/row cursor-default text-xs',
    disabled: waiting,
    'data-item': item.id,
    'data-option': option.id,
    'aria-keyshortcuts': [option.edit && 'F2', option.remove && 'Delete'].filter(Boolean).join(' ') || undefined,
    onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
      if (event.repeat || waiting) return
      if (option.edit) renameKey(() => start('edit'))(event)
      if (option.remove && event.key === 'Delete') {
        event.preventDefault()
        start('delete')
      }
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
      {option.remove && <Remove armed={false} disabled={waiting} label={`Delete ${option.label}`}
        question={option.remove.confirm} onArm={() => start('delete')} onConfirm={submit} />}
    </>,
  }
  return item.kind === 'switch'
    ? <DropdownMenuRadioItem {...props} value={option.id} />
    : <DropdownMenuItem {...props} />
}
