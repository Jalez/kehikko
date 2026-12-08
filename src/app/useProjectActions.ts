import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { SpaceEditAnswer, SpaceEditAsked } from '@/canvas/SpacePicker.tsx'
import { chooseOpen, editCanvas, fetchCanvases, readOpen, removeCanvas, saveConnections } from '@/host/canvasesClient.ts'
import type { Held } from './useHeld.ts'
import { addProject, editSpaces, fetchProjects, forgetProject, shareProject } from '@/host/projectsClient.ts'
import type { Writer } from '@/host/writer.ts'
import { loadSpaceKehikot } from '@/host/spaceKehikotStore.ts'
import type { Canvas } from '@/shared/canvases.ts'
import { tidy, type ConnectionsSetting } from '@/shared/connections.ts'
import { chooseProject, type Epics as HeldEpics, type Project } from '@/shared/projects.ts'
import type { SubjectEdit, Subjects } from '@/shared/subject.ts'

export interface ProjectActionInputs {
  projectId: number | null
  openId: number | null
  canvases: readonly Canvas[]
  /** What is written a beat later: sent at once before the page moves on, or a kehikko goes. */
  writer: Pick<Writer, 'flushAll'>
  /** What changes the open project's subject, as it is when an answer lands. */
  changeSubjectRef: MutableRefObject<(edit: SubjectEdit) => void>
  setOpenId: (next: number | null | ((was: number | null) => number | null)) => void
  setOpenIdNow: Dispatch<SetStateAction<number | null>>
  setProjectId: Dispatch<SetStateAction<number | null>>
  setProjects: Dispatch<SetStateAction<Project[]>>
  setCanvases: Dispatch<SetStateAction<Canvas[]>>
  setSubjects: Dispatch<SetStateAction<Subjects>>
  setHeld: Dispatch<SetStateAction<HeldEpics | null>>
  /** Read the open project's holdings again (`app/useHeld.ts`): an answer older than the latest read is dropped. */
  readHeld: Held['readHeld']
  setLocating: (project: number | null) => void
  setTrouble: (said: string | null) => void
  /**
   * The kehikko of the space a project stands in, or null for none (`app/useSpaceKehikot.ts`). Read when
   * it is called.
   */
  kehikkoFor?: (project: number) => number | null
}

/** The kehikko a switch into a project opens: the space's (`kehikkoFor`), else the browser's when it is there, else the first. */
function openedIn(id: number, canvases: readonly Canvas[], kehikkoFor?: (project: number) => number | null): number | null {
  return kehikkoFor?.(id) ?? chooseOpen(canvases, readOpen(window.localStorage), id)
}

/**
 * Into a space the person just made, on its own kehikko: the kehikot and each space's kehikko read again, the
 * kehikko set before the space (one switch).
 */
async function intoNewSpace(
  path: string[],
  kehikko: { id: number } | null | undefined,
  to: { setCanvases: Dispatch<SetStateAction<Canvas[]>>; setOpenId: (next: number | null) => void; changeSubject: (edit: SubjectEdit) => void },
): Promise<void> {
  if (kehikko) {
    const [read] = await Promise.all([fetchCanvases(), loadSpaceKehikot()])
    to.setCanvases(read.canvases)
    to.setOpenId(kehikko.id)
  }
  to.changeSubject({ space: { ids: path } })
}

/**
 * What a person does to the projects, the kehikot and what is in them, from the bar and its menus:
 * each asks the host, then reads again or takes the answer, and a refusal is the host's own sentence
 * on the error line. Moved out of `App.tsx` as it was: no state and no effect of its own, every
 * setter handed in is a state's (or `setOpenId`), and each action keeps its identity for as long as
 * what it reads does not change.
 */
export function useProjectActions({
  projectId,
  openId,
  canvases,
  writer,
  changeSubjectRef,
  setOpenId,
  setOpenIdNow,
  setProjectId,
  setProjects,
  setCanvases,
  setSubjects,
  setHeld,
  readHeld,
  setLocating,
  setTrouble,
  kehikkoFor,
}: ProjectActionInputs) {
  /**
   * Open another project.
   *
   * ## What this does NOT do
   *
   * It does not reload anything. VS Code restarts its extension host when the
   * workspace folder changes, and the user chose against that here for the
   * reason this whole architecture exists: reloading destroys every module's
   * document — a terminal mid-command, a half-typed line, every scroll position
   * — and a running shell dies with it. See `Frames.tsx`.
   *
   * So switching a project is exactly two state changes: which project is open,
   * and which kehikko. Every frame stays mounted, keeps its document, and is
   * TOLD — `kehikot.context` goes out with the new project's name and path, and
   * a module re-reads. A module that ignores the new context is no worse off
   * than it was before this existed, which is the bar an addition has to clear.
   *
   * The kehikko is chosen from the new project's own: the kehikko of the space
   * that project stands in (`shared/spaceKehikot.ts`), else what
   * this browser remembers when it belongs there, else its first. The browser's
   * one id alone was always the project just left's, so another project and
   * back used to land on the first.
   */
  const onProject = useCallback(
    (id: number) => {
      if (id === projectId) return
      /* Sent before the switch, or an arrangement still in flight for the
         kehikko being left would land after the page has moved on. */
      writer.flushAll()
      setProjectId(id)
      setOpenId(openedIn(id, canvases, kehikkoFor))
    },
    [canvases, projectId, writer, kehikkoFor],
  )

  /**
   * Put one project's `.kehikot/` into its history, or take it out again.
   *
   * The answer replaces the row rather than patching the field that was sent,
   * because the server re-reads the `.gitignore` on the way out. That file is
   * one a person can also edit themselves, and a page that drew back the value
   * it had just sent would agree with itself and possibly with nothing else.
   *
   * The refusal is shown rather than swallowed: this writes a file in somebody's
   * repository, and the one failure that must never be silent is the one where
   * the checkbox moved and the file did not.
   */
  const onShareProject = useCallback(async (id: number, shared: boolean) => {
    try {
      const said = await shareProject(id, shared)
      setProjects((was) => was.map((one) => (one.id === said.id ? said : one)))
      setTrouble(null)
    } catch (error) {
      setTrouble(`That .gitignore was not changed: ${(error as Error).message}`)
    }
  }, [])

  /**
   * One edit of the project's spaces from the space picker (`POST /host/spaces`). The tree is read
   * again on success; the answer, refusal sentence included, goes back to the picker, which shows it.
   * A space the person created is where they go, on its own kehikko (the one they chose with it, or a
   * new empty one): one switch, the kehikko set before the space.
   */
  const onEditSpaces = useCallback(
    async (edit: SpaceEditAsked): Promise<SpaceEditAnswer> => {
      if (projectId === null) return { outcome: 'declined', why: 'No project is open.', path: null }
      try {
        const done = await editSpaces(projectId, edit)
        if (done.outcome === 'changed') {
          await readHeld(projectId)
          if ('create' in edit && done.path) await intoNewSpace(done.path, done.kehikko, { setCanvases, setOpenId, changeSubject: changeSubjectRef.current })
        }
        return done
      } catch (error) {
        return { outcome: 'declined', why: (error as Error).message, path: null }
      }
    },
    [projectId],
  )

  /**
   * A project found again where its folder went ("Locate…"). Same row, same
   * kehikot, same Inbox; only the path changed, so the list is read again and
   * the page stands in it.
   */
  const onLocated = useCallback(async (found: Project) => {
    setLocating(null)
    try {
      const [read, everyProject] = await Promise.all([fetchCanvases(), fetchProjects()])
      setProjects(everyProject)
      setCanvases(read.canvases)
      setSubjects(read.subjects)
      setProjectId(found.id)
      setOpenId((was) => (read.canvases.some((c) => c.id === was && c.project === found.id) ? was : chooseOpen(read.canvases, null, found.id)))
      setTrouble(null)
    } catch (error) {
      setTrouble(`The projects could not be read again: ${(error as Error).message}`)
    }
  }, [])

  /**
   * Stop holding a folder as a project. Nothing on disk is deleted.
   *
   * The canvases are re-read rather than filtered here, because forgetting a
   * project takes its kehikot with it by `on delete cascade` and this page has
   * no way to know which ones without asking. If the project being forgotten is
   * the open one, the page moves to whatever is left — the alternative is a
   * header naming a project that no longer exists over a canvas that went with
   * it.
   */
  const onForgetProject = useCallback(
    async (id: number) => {
      try {
        await forgetProject(id)
        const [found, everyProject] = await Promise.all([fetchCanvases(), fetchProjects()])
        setProjects(everyProject)
        setCanvases(found.canvases)
        setSubjects(found.subjects)
        if (id === projectId) {
          const next = chooseProject(everyProject, null)
          setProjectId(next)
          setOpenId(chooseOpen(found.canvases, null, next))
        }
        setTrouble(null)
      } catch (error) {
        setTrouble(`That project was not forgotten: ${(error as Error).message}`)
      }
    },
    [projectId],
  )

  /**
   * Add a folder as a project, and go and stand in it.
   *
   * The canvases are re-read rather than patched, because adding a project also
   * makes its first kehikko — see `addProject` in `server/projects/projects.ts` — and
   * the page has no way to know its id without asking.
   */
  const onAddProject = useCallback(
    async (path: string) => {
      try {
        const added = await addProject(path)
        const [found, everyProject] = await Promise.all([fetchCanvases(), fetchProjects()])
        setProjects(everyProject)
        setCanvases(found.canvases)
        setSubjects(found.subjects)
        setProjectId(added.id)
        setOpenId(chooseOpen(found.canvases, null, added.id))
        setTrouble(null)
      } catch (error) {
        /* The server's own sentence. "That is a file. A project is a folder."
           is something a person can act on; a status code is not. */
        setTrouble(`That folder was not added: ${(error as Error).message}`)
      }
    },
    [],
  )

  /**
   * Rename any kehikko, not only the open one — from Kehikko settings › General,
   * which the gear on every row of the kehikko menu opens.
   */
  const onRename = useCallback(
    async (id: number, name: string): Promise<{ ok: true } | { ok: false; why: string }> => {
      /* Sent now and answered: the name on screen changes with the host's answer, never before it. */
      try {
        const saved = await editCanvas(id, { name })
        setCanvases((was) => was.map((canvas) => (canvas.id === id ? { ...canvas, name: saved.name } : canvas)))
        return { ok: true }
      } catch (error) {
        return { ok: false, why: error instanceof Error ? error.message : 'the host did not answer' }
      }
    },
    [],
  )

  const onDelete = useCallback(
    async (id: number) => {
      /* Sent before the delete, or a pending arrangement for this canvas would
         arrive after it and recreate nothing, quietly, in a 404 nobody reads. */
      writer.flushAll()
      try {
        await removeCanvas(id)
        setCanvases((was) => {
          const left = was.filter((canvas) => canvas.id !== id)
          /* The raw setter: this runs inside an updater, which must not touch
             the page. A kehikko that is being deleted is not faded out. */
          setOpenIdNow((current) => (current === id ? (left[0]?.id ?? null) : current))
          return left
        })
      } catch (error) {
        setTrouble((error as Error).message)
      }
    },
    [writer],
  )

  const onConnections = useCallback(
    (next: ConnectionsSetting) => {
      const id = openId
      if (id === null) return
      const setting = tidy(next)
      setCanvases((was) => was.map((canvas) => (canvas.id === id ? { ...canvas, connections: setting } : canvas)))
      saveConnections(id, setting).catch((error: Error) =>
        setTrouble(`The connections on this kehikko could not be saved: ${error.message}. What is on screen is unchanged; it is what is stored that is behind.`),
      )
    },
    [openId],
  )

  return {
    onProject,
    onShareProject,
    onEditSpaces,
    onLocated,
    onForgetProject,
    onAddProject,
    onRename,
    onDelete,
    onConnections,
  }
}
