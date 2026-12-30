import { AgentSpace } from '@/host/primaryStore.ts'
import { useContext } from 'react'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button.tsx'
import { projectPrimaryRequest } from '@/host/kehikkoSettingsClient.ts'
import type { KehikkoSettingsAnswer } from '@/shared/kehikkoSettings.ts'
import type { ProjectPrimary } from '@/shared/projectPrimary.ts'

const reasons = {
  already: 'Already primary',
  missing: 'Module missing. Add it first.',
  full: 'Module missing. Make room first.',
  tertiary: 'Tertiary here. Choose separately to change its role.',
  secondary: 'Secondary here. Choose separately to change its role.',
  unavailable: 'Unavailable or awaiting a choice in this space.',
}

export function ProjectPrimaryPanel({ project, kehikko, proposal, onChanged }: {
  proposal?: string
  project: number
  kehikko: number
  onChanged(answer: KehikkoSettingsAnswer): void
}) {
  const space = useContext(AgentSpace)
  const [preview, setPreview] = useState<ProjectPrimary | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function request(target: string | null, apply?: ProjectPrimary) {
    setBusy(true)
    setError('')
    try {
      const result = await projectPrimaryRequest(kehikko, project, target, apply)
      setPreview(result)
      const local = result.applied.find(one => one.id === kehikko && (one.space ?? '') === space)
      if (local) onChanged(local.answer)
    } catch (problem) {
      setError((problem as Error).message)
      setPreview(null)
    } finally {
      setBusy(false)
    }
  }
  // The panel is keyed by kehikko and proposal. A replay cannot enqueue another action.
  const opened = useRef(false)
  useEffect(() => {
    if (!proposal || opened.current) return
    opened.current = true
    void request(proposal)
  }, [proposal])
  const count = preview?.rows.filter(one => one.status === 'change').length
  const name = (id: string | null) => preview?.choices.find(one => one.module === id)?.name ?? id ?? 'No primary'
  return (
    <section data-settings-target="project-primary" className="mt-4 flex flex-col gap-2 border-t pt-4 text-sm">
      <h3 className="font-medium">Project primary agent{preview && ' · ' + preview.name}</h3>
      <p>Only you can approve this change. New work and shared news in each changed space go to the selected agent. Spaces without a known layout are skipped. Running sessions, layouts and fallback agents stay as they are.</p>
      {!preview ? (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => request(null)}>Choose for this project</Button>
      ) : (
        <>
          {!preview.choices.length && <p>No agents can take new work here.</p>}
          <div className="flex flex-wrap gap-2">
            {preview.choices.map(one => (
              <Button key={one.module} size="sm" variant="outline" disabled={busy} onClick={() => request(one.module)}>Preview {one.name}</Button>
            ))}
          </div>
          {preview.target && <div aria-live="polite">
            <p className="font-medium">{name(preview.target)} · {preview.applied.length ? 'Changed ' + preview.applied.length : count + ' to change'}</p>
            <ul className="divide-y">
              {preview.rows.map(row => (
                <li key={row.space ?? row.id} className="py-2">
                  <strong>{row.name}</strong> ({row.key}) · {name(row.primary)} · {row.status === 'change'
                    ? (preview.applied.length ? 'Changed to ' : 'Will change to ') + name(preview.target)
                    : reasons[row.status]}
                </li>
              ))}
            </ul>
            {!!count && !preview.applied.length && (
              <Button size="sm" disabled={busy} onClick={() => request(preview.target, preview)}>Apply {name(preview.target)} to {count}</Button>
            )}
          </div>}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
