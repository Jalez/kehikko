import { Lock, Plus, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Dialog } from '@/components/ui/dialog.tsx'
import { ModalBody, ModalContent, ModalHeader } from '@/components/ui/modal.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Label } from '@/components/ui/label.tsx'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select.tsx'
import { Switch } from '@/components/ui/switch.tsx'
import { controlFor, numberOf, type SettingField } from '@/shared/moduleSettings.ts'
import { TARGET_ATTR } from '@/host/settingsTarget.ts'
import { IconButton } from './IconButton.tsx'

export type Note = { tone: 'saved' | 'refused'; text: string }

export function Field({
  field,
  value,
  note,
  busy,
  onChange,
}: {
  field: SettingField
  value: unknown
  note: Note | null
  busy: boolean
  onChange(value: unknown): void
}) {
  const id = `setting-${field.key}`
  const control = controlFor(field)
  const described = field.description ? `${id}-about` : undefined
  const label = (
    <Label htmlFor={id} className="text-sm leading-snug font-medium">
      {field.label}
    </Label>
  )
  return (
    <div className="-mx-1.5 flex min-w-0 flex-col gap-1.5 rounded-md px-1.5 py-1 transition-colors data-[lit=true]:bg-amber-500/10 data-[lit=true]:ring-2 data-[lit=true]:ring-amber-500/50" data-setting={field.key} data-control={control} {...{ [TARGET_ATTR]: field.key }}>
      {control === 'switch' ? (
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            {label}
            <About id={described} field={field} />
          </div>
          <Switch
            id={id}
            checked={value === true}
            disabled={busy}
            aria-describedby={described}
            onCheckedChange={(next) => onChange(next === true)}
          />
        </div>
      ) : (
        <>
          {label}
          <About id={described} field={field} />
          {control === 'select' ? (
            <NativeSelect id={id} value={typeof value === 'string' ? value : ''} disabled={busy} aria-describedby={described} onChange={(event) => onChange(event.target.value)}>
              {(field.choices ?? []).map((choice) => (
                <NativeSelectOption key={choice.value} value={choice.value}>
                  {choice.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          ) : control === 'lines' ? (
            <Lines id={id} value={Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string') : []} busy={busy} onChange={onChange} />
          ) : (
            <Typed id={id} number={control === 'number'} value={value} busy={busy} described={described} onChange={onChange} />
          )}
        </>
      )}
      <span role="status" aria-live="polite" className={note?.tone === 'refused' ? 'text-destructive text-xs' : 'text-muted-foreground text-xs'} data-setting-note={note?.tone}>
        {note?.text ?? ''}
      </span>
    </div>
  )
}

function About({ id, field }: { id: string | undefined; field: SettingField }) {
  if (!field.description && !field.personOnly && field.scope !== 'machine') return null
  return (
    <p id={id} className="text-muted-foreground text-xs leading-relaxed">
      {field.description}
      {field.personOnly ? (
        <span className="ml-1 inline-flex items-center gap-1 whitespace-nowrap" data-person-only>
          <Lock className="size-3" aria-hidden />
          only you can change this
        </span>
      ) : null}
      {field.scope === 'machine' ? <span className="ml-1 whitespace-nowrap">· for this computer</span> : null}
    </p>
  )
}

/** A text or number field: saved on Enter and when it loses focus, when it changed. */
function Typed({
  id,
  number,
  value,
  busy,
  described,
  onChange,
}: {
  id: string
  number: boolean
  value: unknown
  busy: boolean
  described: string | undefined
  onChange(value: unknown): void
}) {
  const shown = value === undefined || value === null ? '' : String(value)
  const [text, setText] = useState(shown)
  useEffect(() => setText(shown), [shown])
  const commit = () => {
    if (text === shown) return
    if (!number) return onChange(text)
    const read = numberOf(text)
    onChange(read === null ? text : read)
  }
  return (
    <Input
      id={id}
      type={number ? 'number' : 'text'}
      value={text}
      disabled={busy}
      aria-describedby={described}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
        if (event.key === 'Escape') setText(shown)
      }}
    />
  )
}

/** A list: one line each, edited in place, removed with ✕ and added at the foot. Each edit is one change. */
function Lines({ id, value, busy, onChange }: { id: string; value: readonly string[]; busy: boolean; onChange(value: string[]): void }) {
  const [adding, setAdding] = useState('')
  const add = () => {
    const line = adding.trim()
    if (!line) return
    onChange([...value, line])
    setAdding('')
  }
  return (
    <div className="flex min-w-0 flex-col gap-1.5" data-lines>
      {value.map((line, at) => (
        <div key={`${at}:${line}`} className="flex min-w-0 items-center gap-1.5">
          <Line
            value={line}
            busy={busy}
            label={`line ${at + 1}`}
            onChange={(next) => onChange(next.trim() ? value.map((one, n) => (n === at ? next.trim() : one)) : value.filter((_, n) => n !== at))}
          />
          <IconButton label={`remove line ${at + 1}`} className="size-8" disabled={busy} onClick={() => onChange(value.filter((_, n) => n !== at))}>
            <X className="size-3.5" aria-hidden />
          </IconButton>
        </div>
      ))}
      <div className="flex min-w-0 items-center gap-1.5">
        <Input
          id={id}
          value={adding}
          placeholder="Add a line"
          disabled={busy}
          onChange={(event) => setAdding(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') add()
          }}
        />
        <IconButton label="add the line" variant="outline" className="size-8" disabled={busy || !adding.trim()} onClick={add}>
          <Plus className="size-3.5" aria-hidden />
        </IconButton>
      </div>
    </div>
  )
}

function Line({ value, busy, label, onChange }: { value: string; busy: boolean; label: string; onChange(value: string): void }) {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  const commit = () => {
    if (text !== value) onChange(text)
  }
  return (
    <Input
      value={text}
      aria-label={label}
      disabled={busy}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') commit()
      }}
    />
  )
}

/** The file, read-only, when no module here opens files. */
export function FileDialog({ shown, name, onClose }: { shown: { file: string; text: string } | null; name: string; onClose(): void }) {
  return (
    <Dialog open={shown !== null} onOpenChange={(open) => (open ? null : onClose())}>
      <ModalContent className="sm:max-w-2xl" data-settings-file>
        <ModalHeader title={shown?.file} titleClassName="font-mono" description={<>Read-only. {name} writes this file; change its settings in the form.</>} />
        <ModalBody>
          <pre className="bg-muted/50 rounded-md p-3 font-mono text-xs whitespace-pre-wrap">
            {shown?.text ? shown.text : '(The file is not there yet: every setting has its default.)'}
          </pre>
        </ModalBody>
      </ModalContent>
    </Dialog>
  )
}
