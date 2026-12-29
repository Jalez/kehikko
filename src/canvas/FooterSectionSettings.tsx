import { useState } from 'react'
import { Button } from '@/components/ui/button.tsx'
import { Input } from '@/components/ui/input.tsx'
import { available, changeName, itemKey, type Sections } from '@/host/footerSections.ts'
import type { SettingsProject } from './SettingsProject.tsx'
import { useFooterSections } from './useFooterSections.ts'

export function FooterSectionSettings({ project }: { project: SettingsProject }) {
  const { state, save } = useFooterSections(project.id)
  const { names, membership, enabled } = state
  const [failed, setFailed] = useState(false)
  const [draft, setDraft] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  function write(next: Sections) {
    const ok = save(next)
    setFailed(!ok)
    return ok
  }
  function edit(name: string | null) {
    setEditing(name)
    setDraft(name ?? '')
  }
  const valid = available(names.filter(name => name !== editing), draft)
  return (
    <fieldset className="min-w-0 space-y-3 rounded-lg border p-4 text-sm">
      <legend className="px-1 font-medium">Kehikko footer</legend>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={enabled} onChange={() => write({ ...state, enabled: !enabled })} />
        Show named sections on this device
      </label>
      {enabled && <>
        <p className="text-muted-foreground text-xs">Each nonempty section gets a row. Removing a section leaves its kehikkos in Ungrouped.</p>
        {names.map(name => (
          <div key={name} className="flex items-center gap-2">
            <span className="flex-1 truncate" title={name}>{name}</span>
            <Button size="sm" variant="outline" aria-label={'Rename ' + name} onClick={() => edit(name)}>Rename</Button>
            <Button size="sm" variant="ghost" aria-label={'Remove ' + name} onClick={() => {
              if (write(changeName(state, name, null)) && editing === name) edit(null)
            }}>Remove</Button>
          </div>
        ))}
        <form className="flex flex-wrap gap-2" onSubmit={event => {
          event.preventDefault()
          if (!valid) return
          const name = draft.trim()
          if (write(editing ? changeName(state, editing, name) : { ...state, names: [...names, name] })) edit(null)
        }}>
          <Input className="min-w-24 flex-1" aria-label="Section name" placeholder="Section name" maxLength={48} value={draft} onChange={event => setDraft(event.target.value)} />
          <Button size="sm" type="submit" disabled={!valid}>{editing ? 'Save name' : 'Add section'}</Button>
          {editing && <Button size="sm" type="button" variant="ghost" onClick={() => edit(null)}>Cancel</Button>}
          {draft.trim() && !valid && <p className="w-full text-xs">Choose a name different from existing sections and Ungrouped.</p>}
        </form>
        {!!names.length && project.footerItems?.map(item => (
          <label key={item.id} className="flex items-center gap-2">
            <span className="flex-1 truncate" title={item.name}>{item.name}</span>
            <select className="bg-background max-w-[55%] rounded-md border p-1" value={membership[itemKey(item)] ?? ''}
              onChange={event => write({ ...state, membership: { ...membership, [itemKey(item)]: event.target.value } })}>
              <option value="">Ungrouped</option>
              {names.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
        ))}
      </>}
      {failed && <p role="alert">Could not save footer settings on this device.</p>}
    </fieldset>
  )
}
