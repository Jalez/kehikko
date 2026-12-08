import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { SpaceEditAnswer, SpaceEditAsked } from '@/canvas/SpacePicker.tsx'
import { chooseOpen, editCanvas, fetchCanvases, readOpen, removeCanvas, saveConnections } from '@/host/canvasesClient.ts'
import type { Held } from './useHeld.ts'
import { addProject, createEpic, deleteEpic, editParts, editSpaces, fetchProjects, forgetProject, retitleEpic, shareProject } from '@/host/projectsClient.ts'
import type { Writer } from '@/host/writer.ts'
import { loadSpaceKehikot } from '@/host/spaceKehikotStore.ts'
import type { Canvas } from '@/shared/canvases.ts'
import { tidy, type ConnectionsSetting } from '@/shared/connections.ts'
import { unpicked, type PartsEdit } from '@/shared/parts.ts'
import { chooseProject, type Epics as HeldEpics, type Project } from '@/shared/projects.ts'
import { subjectOf, withEdit, type SubjectEdit, type Subjects } from '@/shared/subject.ts'

export interface ProjectActionInputs {
  projectId: number | null
  openId: number | null
  canvases: readonly Canvas[]
  about: Pick<ReturnType<typeof subjectOf>, 'epic'>
  /** What is written a beat later: sent at once before the page moves on, or a kehikko goes. */
  writer: Pick<Writer, 'flushAll'>
  changeSubject: (edit: SubjectEdit) => void
  /** The same, and the stored picks, as they are when an answer lands. */
  changeSubjectRef: MutableRefObject<(edit: SubjectEdit) => void>
  storedPartsRef: MutableRefObject<ReturnType<typeof subjectOf>['parts']>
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
  about,
  writer,
  changeSubject,
  changeSubjectRef,
  storedPartsRef,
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
   * Change what one epic is called. Nothing else about it moves.
   *
   * ## The subject is deliberately not touched
   *
   * A retitle is not a pick. `subject.epic` holds a SLUG, the slug has not
   * changed, and every framed module goes on being told exactly what it was
   * told before — no `kehikot.context` goes out, no module re-reads anything,
   * and the project is on the same epic it was on a second ago. That is
   * the whole claim this control makes, and the moment this handler also set a
   * subject it would stop being true.
   *
   * ## Why the list is re-read rather than patched
   *
   * The server sorts epics by title, so the row that was just retitled belongs
   * somewhere else in the list; patching the title in place would leave a
   * picker sorted by what things used to be called. `held` is not cleared
   * first, so the menu shows the list it already had until the new one lands
   * rather than blinking through "reading epics…" under an open dropdown.
   *
   * Answers whether it was written, because the form stays open over a refusal
   * — see `Epics.tsx`. The sentence is the server's own: "A title is at most
   * 200 characters and that one is 640" is something a person can act on.
   */
  const onRetitleEpic = useCallback(
    async (slug: string, title: string): Promise<boolean> => {
      if (projectId === null) return false
      try {
        await retitleEpic(projectId, slug, title)
        await readHeld(projectId)
        setTrouble(null)
        return true
      } catch (error) {
        setTrouble(`${slug} was not retitled: ${(error as Error).message}`)
        return false
      }
    },
    [projectId],
  )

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
   * One edit of the open epic's list of parts, from the picker in the bar:
   * add, rename, move or remove. Answers whether it was made.
   *
   * The server decides and writes (`editParts` in `server/projects/holdings.ts`); the
   * row it answers with replaces the one this page has, so the picker shows
   * the edit at once and `context.parts` carries it to every module in the
   * same render. Every other page standing in the project hears through
   * `context.content`. A refusal is the server's own sentence on the error
   * line, and the picker's name box is left standing.
   */
  const onEditParts = useCallback(
    async (edit: PartsEdit): Promise<boolean> => {
      const epic = about.epic
      if (projectId === null || epic === null) return false
      try {
        const done = await editParts(projectId, epic, edit)
        const row = done.epic
        if (row) setHeld((was) => (was ? { ...was, epics: was.epics.map((one) => (one.slug === row.slug ? row : one)) } : was))
        if (done.result.outcome === 'declined' || done.result.outcome === 'no-such-part') {
          setTrouble(
            done.result.outcome === 'declined'
              ? `The parts of ${epic} were not changed: ${done.result.why}`
              : `The parts of ${epic} were not changed: that part is no longer one of them.`,
          )
          return false
        }
        /* A part the person removed here while it was picked: the pick goes
           with it, in the same render as the list, so the bar never says "a
           picked part is gone" about their own press. See `unpicked`. */
        const left = unpicked(storedPartsRef.current, edit)
        if (left) changeSubjectRef.current({ parts: left })
        setTrouble(null)
        return true
      } catch (error) {
        setTrouble(`The parts of ${epic} were not changed: ${(error as Error).message}`)
        return false
      }
    },
    [projectId, about.epic],
  )

  /**
   * Make a new epic in the open project, and open it on this kehikko.
   *
   * ## Opening it is the half that makes the button do something
   *
   * A create that left the kehikko on the epic it was on would be a `+` that
   * appears to do nothing: the dropdown gains a row the menu is not open to
   * show, and the person is looking at the same canvas. So the subject moves
   * to the new epic — which is the opposite of what `onRetitleEpic` does, and
   * the opposite of what the door's `create_epic` does, and all three are
   * right. A retitle changes a label, not what the project is on. An agent
   * creating an epic is not the person, and which epic a person is looking at
   * is theirs. A person pressing `+` and typing a title has said, as plainly
   * as a pointer can, that THIS is the epic they want to be on.
   *
   * The list is re-read before the subject moves, so that the select has the
   * row to show as chosen by the time it is chosen; a subject set to a slug
   * the list does not yet hold would draw the slug bare for a frame.
   *
   * Answers whether it was written, for the reason `onRetitleEpic` does: the
   * form stays open over a refusal with the typed title and slug still in it,
   * and the server's sentence — "there is already an epic called that" — goes
   * to the header's error line, where every other refusal goes.
   */
  const onCreateEpic = useCallback(
    async (slug: string, title: string): Promise<boolean> => {
      if (projectId === null) return false
      try {
        const made = await createEpic(projectId, slug, title)
        await readHeld(projectId)
        changeSubject({ epic: made.epic.slug })
        setTrouble(null)
        return true
      } catch (error) {
        setTrouble(`${slug || 'that epic'} was not created: ${(error as Error).message}`)
        return false
      }
    },
    [projectId, changeSubject],
  )

  /**
   * Delete one epic's file from the open project.
   *
   * If the project was on it, it moves to no epic — a subject naming a file
   * that is gone would be a header pointing at nothing. The server does the
   * same on its side; this is the screen agreeing without waiting for a read.
   * A slug remembered from somewhere this did not reach is left to
   * `toWireContext`'s fallback, which is what it is for.
   */
  const onDeleteEpic = useCallback(
    async (slug: string) => {
      if (projectId === null) return
      try {
        await deleteEpic(projectId, slug)
        await readHeld(projectId)
        if (about.epic === slug) setSubjects((was) => withEdit(was, projectId, { epic: null }))
        setTrouble(null)
      } catch (error) {
        setTrouble(`${slug} was not deleted: ${(error as Error).message}`)
      }
    },
    [projectId, about.epic],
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
    onRetitleEpic,
    onEditSpaces,
    onEditParts,
    onCreateEpic,
    onDeleteEpic,
    onLocated,
    onForgetProject,
    onAddProject,
    onRename,
    onDelete,
    onConnections,
  }
}
