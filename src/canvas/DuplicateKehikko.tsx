import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button.tsx'
import { Dialog } from '@/components/ui/dialog.tsx'
import { Input } from '@/components/ui/input.tsx'
import { Label } from '@/components/ui/label.tsx'
import { ModalBody, ModalContent, ModalHeader } from '@/components/ui/modal.tsx'
import { editCanvas } from '@/host/canvasesClient.ts'
import { copyKehikko } from '@/host/fromProjectClient.ts'
import { onDuplicateKehikko } from '@/host/onboardingClient.ts'
import type { Canvas } from '@/shared/canvases.ts'
import { TAKE_DEFAULT } from '@/shared/fromProject.ts'

/**
 * "Duplicate this kehikko…" in the kehikko menu: a version of the open kehikko to change while the
 * original stays as it was. The person's words: "different versions of existing kehikkos" to switch
 * between — and the kehikko menu already switches a space between kehikot.
 *
 * The copy is the server's (`copyKehikko`, the writer `create_kehikko` with `from` and the New kehikko
 * dialog use, through the page-only `/host/kehikot/copy`), in the open kehikko's own project: every
 * container, where it was and as it was (pins, filters, version pins), its connection choices, skills
 * and primary agent, named "<name> (copy)". The original is read and never written. The page then
 * takes the person to the copy, which makes it the space's kehikko by the usual rule; the original is
 * still listed in the kehikko menu, and picking it switches back.
 *
 * What a module keeps for a container belongs to the space (protocol 2.133.0), not to a kehikko, so the
 * copy shows the same module state the original showed here: the window says so rather than promising
 * a fresh start or a copy of it.
 *
 * The window says it was copied and offers the copy's name to change at once; Enter keeps what is typed.
 */
export const DUPLICATE_SAYS = {
  copied: (original: string) => `Copied. “${original}” is still in the kehikko menu.`,
  shared: (original: string) => `Its modules show what they keep for this space, the same as on “${original}”: that belongs to the space, not to a kehikko.`,
  failed: (why: string) => `Nothing was copied: ${why}`,
} as const

type DuplicateKehikkoProps = {
  /** The open project, where the copy is made beside the original. */
  project: number | null
  /** The open kehikko: the one duplicated. */
  open: Canvas | null
  /** Put the copy in the list and go to it; again with its new name after a rename. */
  onMade(canvas: Canvas): void
  copy?: typeof copyKehikko
  rename?: typeof editCanvas
}

function useDuplicate({ project, open, onMade, copy = copyKehikko, rename = editCanvas }: DuplicateKehikkoProps) {
  const [made, setMade] = useState<{ copy: Canvas; original: string } | null>(null)
  const [name, setName] = useState('')
  const [said, setSaid] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  /* The kehikko and project at the moment of the press, read from the listener. */
  const now = useRef({ project, open, onMade })
  now.current = { project, open, onMade }

  useEffect(
    () =>
      onDuplicateKehikko(() => {
        const { project: into, open: from } = now.current
        if (into === null || !from) return
        setBusy(true)
        void copy({ from: from.id, into, name: '', take: TAKE_DEFAULT })
          .then(({ canvas }) => {
            now.current.onMade(canvas)
            setMade({ copy: canvas, original: from.name })
            setName(canvas.name)
            setSaid(null)
          })
          .catch((error: unknown) => {
            setMade(null)
            setSaid(DUPLICATE_SAYS.failed(error instanceof Error ? error.message : 'the host did not answer.'))
          })
          .finally(() => setBusy(false))
      }),
    [copy],
  )

  const close = () => {
    setMade(null)
    setSaid(null)
  }
  const keep = async () => {
    if (!made) return
    const wanted = name.trim()
    if (!wanted || wanted === made.copy.name) return close()
    setBusy(true)
    try {
      now.current.onMade(await rename(made.copy.id, { name: wanted }))
      close()
    } catch (error) {
      setSaid(error instanceof Error ? error.message : 'The host did not answer, so the name stayed.')
    } finally {
      setBusy(false)
    }
  }

  return { made, name, setName, said, busy, close, keep }
}

export function DuplicateKehikko(props: DuplicateKehikkoProps) {
  const { made, name, setName, said, busy, close, keep } = useDuplicate(props)

  return (
    <Dialog open={made !== null || said !== null} onOpenChange={(next) => (next ? null : close())}>
      <ModalContent className="sm:max-w-md" data-duplicate-kehikko="">
        <ModalHeader title={made ? DUPLICATE_SAYS.copied(made.original) : 'Duplicate this kehikko'} titleClassName="text-base" />
        <ModalBody className="gap-3">
          {made ? (
            <form
              className="flex flex-col gap-3"
              onSubmit={(event) => {
                event.preventDefault()
                void keep()
              }}
            >
              {made.copy.placements.length > 0 ? <p className="text-muted-foreground text-sm leading-relaxed">{DUPLICATE_SAYS.shared(made.original)}</p> : null}
              <div className="flex flex-col gap-1">
                <Label htmlFor="duplicate-name" className="text-xs">
                  Name of the copy
                </Label>
                <Input
                  id="duplicate-name"
                  value={name}
                  maxLength={60}
                  autoFocus
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => setName(event.target.value)}
                  className="h-8"
                />
              </div>
              {said ? <p className="text-destructive text-xs">{said}</p> : null}
              <div className="flex justify-end">
                <Button type="submit" size="sm" disabled={busy}>
                  {name.trim() && name.trim() !== made.copy.name ? 'Rename' : 'Done'}
                </Button>
              </div>
            </form>
          ) : (
            <p className="text-destructive text-sm" data-duplicate-trouble="">
              {said}
            </p>
          )}
        </ModalBody>
      </ModalContent>
    </Dialog>
  )
}
