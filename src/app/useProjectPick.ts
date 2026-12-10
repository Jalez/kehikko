import { useCallback, useRef, useState } from 'react'

import type { Picked } from '../host/ask.ts'
import { pickedFrom, type Project } from '../shared/projects.ts'

/** What the project picker reads of the page: the projects this host holds, and each module's registered name. */
export interface ProjectPickDeps {
  projects: readonly Project[]
  /** Made further down the page (`byId` in `App.tsx`), so read when a module asks, as `useCanvasControls` reads it. */
  later: { byId: () => ReadonlyMap<string, { name?: string | null }> }
}

/**
 * A module asking the person which project — the ask, held while it waits.
 *
 * ## The one control here whose answer is a person
 *
 * Everything else a module may ask the canvas is settled by the time the
 * handler returns. This opens a dialog and settles when somebody presses
 * something, so what is held is the RESOLVER: the promise the module's
 * response is waiting on, parked in state until `onPicked` or `onCancelled`
 * calls it. Nothing else in this file works this way, and nothing else should
 * — a second one would be a second modal fighting for the screen.
 *
 * Which is also why only one ask is entertained at a time. A module that
 * asked while another dialog was open is `declined` rather than queued: a
 * queue would mean a person answering a question they had forgotten being
 * asked, and the protocol makes a decline survivable.
 */
export function useProjectPick({ projects, later }: ProjectPickDeps) {
  const [asking, setAsking] = useState<{ from: string; name: string; settle: (picked: Picked) => void } | null>(
    null,
  )
  const askingRef = useRef(asking)
  askingRef.current = asking

  /**
   * What the canvas does when a module asks for a project.
   *
   * Through a ref for the reason `filterRef` is (`useCanvasControls.ts`): the work needs this render's
   * projects and this render's registry, and rebuilding `controls` on every
   * change to either would rebuild every conversation on the canvas.
   *
   * Three refusals and they are all `declined`, which is the protocol's word
   * and carries no information about why beyond a sentence for whoever is
   * reading a console. In particular **"this host holds no projects" is a
   * decline and not an outcome of its own** — see the essay on
   * `projectPickResult`: a fourth outcome saying so is an enumeration with a
   * count of zero, and a module that could tell it from a refusal could learn
   * something about the disk by asking.
   */
  const pickRef = useRef<(from: string) => Promise<Picked>>(() =>
    Promise.resolve({ outcome: 'declined', project: null, why: 'This host is not ready to ask anybody yet.' }),
  )
  pickRef.current = (from) => {
    const declined = (why: string): Promise<Picked> =>
      Promise.resolve({ outcome: 'declined' as const, project: null, why })
    if (askingRef.current) {
      return declined('Somebody is already being asked to choose a project.')
    }
    if (projects.length === 0) {
      return declined('This host will not ask right now.')
    }
    /* The name comes off the registration, never off anything the frame said.
       Same rule as `emit`'s sender, and it bites harder here: this is the one
       screen where a person decides whether to hand a program a folder. */
    const name = later.byId().get(from)?.name ?? from
    return new Promise<Picked>((settle) => setAsking({ from, name, settle }))
  }

  /* Pressed a row. The path is the one the server resolved, which is the same
     string `context.projectPath` carries for the open project — a module has no
     way to tell a picked project from the open one, and should not need one. */
  const onPicked = useCallback(
    (project: Project) => {
      const ask = askingRef.current
      if (!ask) return
      setAsking(null)
      /* Its id too (2.1.0) — see `pickedFrom`. */
      ask.settle({ outcome: 'picked', project: pickedFrom(project), why: '' })
    },
    [],
  )

  /* Escape, the overlay, the X and Cancel are one answer. A dialog dismissed
     into silence would leave the module waiting on its own deadline for
     something that is never coming. */
  const onCancelled = useCallback(() => {
    const ask = askingRef.current
    if (!ask) return
    setAsking(null)
    ask.settle({ outcome: 'cancelled', project: null, why: '' })
  }, [])

  return { asking, askingRef, pickRef, onPicked, onCancelled }
}
