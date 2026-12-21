import { useEffect, useState } from 'react'

import { Dialog } from '@/components/ui/dialog.tsx'
import { ModalBody, ModalContent, ModalHeader } from '@/components/ui/modal.tsx'
import { fetchMovable, postMove, type MoveTargets } from '@/host/sessionsClient.ts'
import { ROOT_SPACE_NAME } from '@/shared/spaces.ts'

/**
 * "Move to space…" in the Container menu of a module that runs agent sessions (Jalez/kehikko#817): the person files
 * one of its sessions under another space of the project — one started in the wrong space, whose runs, Inbox items
 * and parent's news would otherwise keep showing there. Its sessions open in the Inbox are listed, each with where it
 * is filed; a press on a space asks the module that keeps the record to move it (`/host/sessions/move`, the page's
 * alone). Labels are the module's text, drawn as text.
 */
export const SESSION_MOVE_SAYS = {
  title: (name: string) => `Move a ${name} session to another space`,
  none: 'None of its sessions is open in this project’s Inbox now, so there is none to move here.',
  unread: 'The host did not answer; nothing was moved.',
  pick: 'Which session:',
  to: 'Move it to:',
} as const

type SessionMoveProps = { project: number | null; module: string; name: string; open: boolean; onClose(): void }

function useSessionMove({ project, module, open }: Pick<SessionMoveProps, 'project' | 'module' | 'open'>) {
  const [targets, setTargets] = useState<MoveTargets | null | 'unread'>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open || project === null) return
    let live = true
    setTargets(null)
    setSaid(null)
    void fetchMovable(project, module).then((got) => {
      if (!live) return
      setTargets(got ?? 'unread')
      setPicked(got?.sessions[0]?.session ?? null)
    })
    return () => {
      live = false
    }
  }, [open, project, module])

  const listed = targets && targets !== 'unread' ? targets : null
  const session = listed?.sessions.find((one) => one.session === picked) ?? null
  const move = async (space: string[]) => {
    if (project === null || !session) return
    setBusy(true)
    const done = await postMove(project, module, session.session, space)
    setBusy(false)
    setSaid(done.ok ? done.said : done.why)
    if (done.ok) setTargets(await fetchMovable(project, module).then((got) => got ?? 'unread'))
  }

  return { targets, picked, setPicked, said, busy, listed, session, move }
}

export function SessionMove(props: SessionMoveProps) {
  const { name, open, onClose } = props
  const { targets, picked, setPicked, said, busy, listed, session, move } = useSessionMove(props)

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? null : onClose())}>
      <ModalContent className="sm:max-w-md" data-session-move="">
        <ModalHeader title={SESSION_MOVE_SAYS.title(name)} titleClassName="text-base" />
        <ModalBody className="gap-3">
          {targets === 'unread' ? <p className="text-destructive text-sm">{SESSION_MOVE_SAYS.unread}</p> : null}
          {listed && !listed.sessions.length ? <p className="text-muted-foreground text-sm">{SESSION_MOVE_SAYS.none}</p> : null}
          {listed && listed.sessions.length ? (
            <>
              <div role="radiogroup" aria-label={SESSION_MOVE_SAYS.pick} className="flex flex-col gap-1">
                <p className="text-muted-foreground text-xs">{SESSION_MOVE_SAYS.pick}</p>
                {listed.sessions.map((one) => (
                  <button
                    key={one.session}
                    type="button"
                    role="radio"
                    aria-checked={one.session === picked}
                    data-move-session={one.session}
                    className={`flex w-full min-w-0 flex-col rounded-sm px-2 py-1 text-left text-xs ${one.session === picked ? 'bg-accent' : 'hover:bg-accent'}`}
                    onClick={() => setPicked(one.session)}
                  >
                    <span className="min-w-0 truncate">{one.label}</span>
                    <span className="text-muted-foreground min-w-0 truncate text-[11px]">in {one.where}</span>
                  </button>
                ))}
              </div>
              <div role="group" aria-label={SESSION_MOVE_SAYS.to} className="flex max-h-56 flex-col gap-0.5 overflow-auto">
                <p className="text-muted-foreground text-xs">{SESSION_MOVE_SAYS.to}</p>
                {listed.spaces.map((space) => {
                  const here = session !== null && session.space.join('/') === space.ids.join('/')
                  return (
                    <button
                      key={space.ids.join('/') || '(root)'}
                      type="button"
                      disabled={busy || here || !session}
                      data-move-to={space.ids.join('/')}
                      className="hover:bg-accent flex w-full min-w-0 items-center rounded-sm px-2 py-0.5 text-left text-xs disabled:opacity-50"
                      onClick={() => void move(space.ids)}
                    >
                      <span className="min-w-0 truncate">{space.ids.length ? space.names.join(' › ') : ROOT_SPACE_NAME}</span>
                      {here ? <span className="text-muted-foreground ml-auto text-[10px]">filed here</span> : null}
                    </button>
                  )
                })}
              </div>
            </>
          ) : null}
          {said ? (
            <p className="text-sm" data-session-move-said="">
              {said}
            </p>
          ) : null}
        </ModalBody>
      </ModalContent>
    </Dialog>
  )
}
