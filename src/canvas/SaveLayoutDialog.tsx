import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button.tsx'
import { Dialog } from '@/components/ui/dialog.tsx'
import { ModalBody, ModalContent, ModalHeader } from '@/components/ui/modal.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Label } from '@/components/ui/label.tsx'
import { saveLayout } from '@/host/layoutsClient.ts'
import { LayoutPreview } from './LayoutPreview.tsx'

type SaveLayoutProps = {
  open: boolean
  onOpenChange(open: boolean): void
  kehikko: { id: number; name: string; placements: readonly { i: string; x: number; y: number; w: number; h: number; wish: number }[] } | null
  save?: typeof saveLayout
}

function useLayoutDraft({ open, kehikko, save = saveLayout }: SaveLayoutProps) {
  const [name, setName] = useState('')
  const [summary, setSummary] = useState('')
  const [where, setWhere] = useState<'project' | 'mine'>('project')
  const [busy, setBusy] = useState(false)
  const [said, setSaid] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setName(kehikko?.name ?? '')
    setSummary('')
    setWhere('project')
    setSaid(null)
    setSaved(null)
  }, [open, kehikko?.name])

  const empty = !kehikko || kehikko.placements.length === 0

  function submit() {
    if (!kehikko) return
    setBusy(true)
    setSaid(null)
    void save({ kehikko: kehikko.id, name, summary, where })
      .then((layout) =>
        setSaved(
          where === 'project'
            ? `Saved as ${layout.name} in the project’s .kehikot/host/layouts/. Commit it and everybody on the project can start from it.`
            : `Saved as ${layout.name} for you, on this computer. It is offered in every project.`,
        ),
      )
      .catch((error: unknown) => setSaid((error as Error).message))
      .finally(() => setBusy(false))
  }

  return { name, setName, summary, setSummary, where, setWhere, busy, said, saved, empty, submit }
}

/** "Save this kehikko as a layout…": a name, and whether it is the project's or the person's own. */
export function SaveLayoutDialog(props: SaveLayoutProps) {
  const { open, onOpenChange, kehikko } = props
  const draft = useLayoutDraft(props)
  const { saved } = draft
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <ModalContent className="sm:max-w-md" data-save-layout="">
        <ModalHeader
          title="Save this kehikko as a layout"
          titleClassName="text-base"
          description={
            <>
              A layout is the arrangement only — which modules, where and how big. New kehikot can start from it.
            </>
          }
          descriptionClassName="text-sm leading-relaxed"
        />
        <ModalBody className="gap-3">
        {kehikko ? (
          <LayoutPreview
            containers={kehikko.placements.map((p) => ({ module: p.i, x: p.x, y: p.y, w: p.w, h: p.wish || p.h }))}
            className="h-24 w-full"
          />
        ) : null}
        {saved ? (
          <p className="text-sm" data-layout-saved="">
            {saved}
          </p>
        ) : (
          <LayoutForm draft={draft} onOpenChange={onOpenChange} />
        )}
        </ModalBody>
      </ModalContent>
    </Dialog>
  )
}

function LayoutForm({ draft, onOpenChange }: { draft: ReturnType<typeof useLayoutDraft>; onOpenChange(open: boolean): void }) {
  const { name, setName, summary, setSummary, where, setWhere, busy, said, empty, submit } = draft
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor="save-layout-name" className="text-xs">
          Name
        </Label>
        <Input id="save-layout-name" value={name} maxLength={60} onChange={(event) => setName(event.target.value)} className="h-8" />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="save-layout-summary" className="text-xs">
          What it is for <span className="text-muted-foreground font-normal">(optional)</span>
        </Label>
        <Input id="save-layout-summary" value={summary} maxLength={200} onChange={(event) => setSummary(event.target.value)} className="h-8" />
      </div>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-xs font-medium">Keep it for</legend>
        {(
          [
            ['project', 'This project', 'in .kehikot/host/layouts/ — it travels with the project, for everybody on it'],
            ['mine', 'Just me', 'on this computer — offered in every project, shared with nobody'],
          ] as const
        ).map(([value, title, note]) => (
          <label key={value} className="hover:bg-accent/50 flex cursor-default items-start gap-2 rounded-md border p-2 text-sm">
            <input
              type="radio"
              name="save-layout-where"
              value={value}
              checked={where === value}
              onChange={() => setWhere(value)}
              className="accent-primary mt-0.5"
            />
            <span className="flex flex-col">
              <span>{title}</span>
              <span className="text-muted-foreground text-xs">{note}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {empty ? <p className="text-muted-foreground text-xs">There is nothing on this kehikko to save yet.</p> : null}
      {said ? <p className="text-destructive text-xs">{said}</p> : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={busy || empty || !name.trim()}>
          Save layout
        </Button>
      </div>
    </form>
  )
}
