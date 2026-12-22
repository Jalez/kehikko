import { GitPullRequest } from 'lucide-react'
import { IconButton } from './IconButton.tsx'
import { useRef, useState } from 'react'
import type { StackView } from '@/shared/mergeStack.ts'

const button = 'rounded border px-3 py-1 disabled:opacity-50'
export function MergeStack({ project, uid, space, kehikko }: { project: number; uid: string; space: readonly string[]; kehikko: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [data, setData] = useState<{ view: StackView; choices: string[][] }>()
  const [selected, select] = useState<string[][]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function read(action?: 'start' | 'pause' | 'resume' | 'stop') {
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/host/merge-stack', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ project, uid, space, control: action ? { action, steps: selected, kehikko } : undefined }),
      })
      const result = await response.json()
      if (response.ok) {
        setData(result)
        if (action) select([])
      } else setError(result.error)
    } catch {
      setError('Could not read the objective. Refresh to try again.')
    } finally {
      setBusy(false)
    }
  }
  const view = data?.view
  return (
    <>
      <IconButton
        label="Merge readiness"
        className="size-6"
        onClick={() => {
          dialog.current?.showModal()
          void read()
        }}
      >
        <GitPullRequest aria-hidden className="size-3.5" />
      </IconButton>
      <dialog
        ref={dialog}
        aria-label="Merge readiness"
        className="m-auto max-h-[80vh] w-[32rem] max-w-[95vw] rounded-lg bg-background p-5 text-foreground shadow-xl backdrop:bg-black/40"
      >
        <div className="flex items-center justify-between">
          <strong>Merge readiness · {view?.state}</strong>
          <button onClick={() => dialog.current?.close()}>Close</button>
        </div>
        <p className="my-3 text-sm">
          One objective per project. Check each change in order for current approval, green CI and its checklist. The coordinator receives
          reminders within existing permissions.
        </p>
        {error && <p role="alert">{error}</p>}
        <fieldset disabled={busy} className="space-y-3 text-sm">
          {view?.state === 'off' ? (
            <ChooseSteps choices={data?.choices ?? []} space={space} selected={selected} select={select} start={() => read('start')} />
          ) : (
            view && <Progress view={view} read={read} />
          )}
          <button className={button} onClick={() => read()}>
            {busy ? 'Checking…' : 'Refresh'}
          </button>
        </fieldset>
      </dialog>
    </>
  )
}

function ChooseSteps({
  choices,
  space,
  selected,
  select,
  start,
}: {
  choices: string[][]
  space: readonly string[]
  selected: string[][]
  select(value: string[][]): void
  start(): void
}) {
  return (
    <>
      <p>Choose spaces in dependency order. Each should hold one open change you authored when ready.</p>
      <div className="max-h-60 overflow-auto">
        {choices.map((ids) => {
          const index = selected.findIndex((s) => s.join('/') === ids.join('/'))
          return (
            <label className="block p-1" key={ids.join('/')}>
              <input
                type="checkbox"
                checked={index >= 0}
                onChange={() => select(index >= 0 ? selected.filter((_, i) => i !== index) : [...selected, ids])}
              />{' '}
              {index >= 0 ? index + 1 + '. ' : ''}
              {ids.join(' / ')}
            </label>
          )
        })}
      </div>
      <button className={button} disabled={!selected.length || selected.length > 20} onClick={start}>
        Start with {space.join('/') || 'Root'} as coordinator
      </button>
    </>
  )
}
function Progress({ view, read }: { view: StackView; read(action: 'stop' | 'resume' | 'pause'): void }) {
  return (
    <>
      <p>Coordinator · {view.space?.join('/') || 'Root'}</p>
      <ol className="list-decimal space-y-2 pl-5">
        {view.steps.map((step) => (
          <li key={step.space.join('/')}>
            <strong>
              {step.space.join('/')} {step.ref}
            </strong>
            <br />
            {step.reason}
          </li>
        ))}
      </ol>
      <div className="flex gap-2">
        {view.state !== 'met' && (
          <button className={button} onClick={() => read(view.state === 'active' ? 'pause' : 'resume')}>
            {view.state === 'active' ? 'Pause' : 'Resume'}
          </button>
        )}
        <button className={button} onClick={() => read('stop')}>
          {view.state === 'met' ? 'Clear' : 'Stop reminders'}
        </button>
      </div>
    </>
  )
}
