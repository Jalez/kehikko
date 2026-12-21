import type { Database } from 'bun:sqlite'
import { statSync } from 'node:fs'
import { basename, resolve } from 'node:path'
import { DescribedWatch } from './describedWatch.ts'
import { idFileIsOurs, isHome, projectFileTracked, readProjectId, sayIdentity, writeProjectId } from '../base/projectIdentity.ts'
import { folderIdentity, projectRootExists } from '../base/projectRoot.ts'

/**
 * Projects: the containers, and the thing this host had the wrong way round.
 *
 * ## What was wrong
 *
 * `canvases` had a `project text` column. A project was a LABEL you could type
 * onto a canvas, and every canvas on this machine had it set to NULL — not
 * through neglect, but because a label nobody has to fill in is a label nobody
 * fills in, and because the relationship it was modelling runs the other way.
 * Kehikot that all read one folder's epics did not say so.
 *
 * The user's own framing settled it: *"a project can have one or many kehikkos
 * — one kehikko can focus on writing documentation, another on design, another
 * on coding. Project and their epics can have one or many kehikkos."* So:
 *
 *     project (a folder on disk)
 *       ├── epics      (.kehikot/host/epics under it, when it has any)
 *       └── kehikot    (many; one per purpose)
 *
 * ## Why a folder, and why that is the whole of it
 *
 * They asked for the VS Code way explicitly, and the mapping holds all the way
 * down: a kehikko is a saved layout, a module is an extension, and a project is
 * `workspaceFolders`. The useful consequence is what it makes UNNECESSARY. A
 * git worktree is a folder, so "pick the worktree" needs no concept of its own
 * (only an id that is not written into what the branch tracks — `identify`);
 * a repository is a folder; a directory of LaTeX chapters with no git in it at
 * all is a folder. This host does not have to know which it got.
 *
 * ## Why a path is the identity and a name is not
 *
 * The path is unique. Two rows on one folder are two names for one project, and
 * every count of "how many projects" would then disagree with the disk. The
 * name is not unique and must not be: two folders may both reasonably be called
 * `notes`, and a host refusing the second would be a host with an opinion
 * about somebody else's filing.
 */

export interface Project {
  id: number
  name: string
  /** Absolute, and real: the path as the filesystem resolved it. */
  path: string
  /** Whether `.kehikot/host/epics` exists under it. Read now, never cached — see below. */
  epics: boolean
  /**
   * Whether this folder has a git history at all.
   *
   * The question only exists to decide whether `shared` is a setting or a
   * sentence. A project that is not a repository has no `.gitignore` worth
   * writing and nothing to share it WITH, and offering a checkbox there would
   * be offering a decision that changes nothing on disk.
   */
  git: boolean
  /**
   * Whether this project's `.kehikot/` goes into its history.
   *
   * `false` — the folder is ignored — is what every project has had until now,
   * because the modules wrote that rule themselves the first time they made
   * their folder. It stopped being obviously right when the papers moved in:
   * ignoring a person's own writing because it sits beside a checklist is the
   * opposite of what the rule was for.
   *
   * Computed on every read, like `epics` and for the same reason, with one
   * extra: the `.gitignore` is a file in somebody's repository that they may
   * edit by hand, another program may rewrite, and a checkout may replace. A
   * stored boolean would be this host reporting what the file said when the
   * project was added, and the first time the two disagreed the checkbox would
   * be lying about a file the person could see.
   */
  shared: boolean
  /**
   * Whether the folder is gone — renamed, moved or deleted since it was added.
   *
   * Read on every list, like `epics`. A missing project is still listed, so the
   * person can see what became of it, and nothing is ever written under it: see
   * `projectRoot.ts`, which is the rule every writer asks.
   */
  missing: boolean
  /**
   * The project's permanent id (protocol 2.1.0): what is in its own
   * `.kehikot/project.json`, and what `context.projectId` carries. Null for a
   * project this host has not yet met in its folder — one already gone when
   * this host first looked. See `identify` and `projectIdentity.ts`.
   */
  uid: string | null
  /**
   * Where the folder was before this host followed it there by itself (a
   * rename or a move, found through its bookmark — see `followProjects`), until
   * a page has said so to the person once. Null otherwise.
   */
  followed: string | null
  /**
   * The person's home folder: what a fresh host opens when nobody has picked
   * a project yet (see `adopt`). Only present when true, and gone once the
   * person picks it themselves. The tour reads it as "no project picked yet"
   * (`src/host/tour.ts`), and the host writes nothing under it
   * (`isReadOnlyRoot`, `projectRoot.ts`).
   */
  home?: true
  /**
   * The branch agents start their work from and updates are pulled from: the
   * one the project's `.kehikot/host/settings.json` names, else origin's
   * default branch. Null when neither says (`baseBranch.ts`).
   */
  baseBranch: string | null
  /** Protocol 2.136.0: `'tree'` once the project's `.kehikot/` mirrors the tree of spaces (`hostTree.ts`). */
  storage?: 'tree'
}

/** A project's row, as stored. */
export type Row = { id: number; name: string; path: string; uid: string | null }

/** A row with what tells its folder from another carrying the same file (`identify`). */
export type Placed = Row & { folder: string | null; carries: string | null }
export const PLACED = 'id, name, path, uid, folder, carries'

/* What `described` read of the disk, kept until the folder says it changed, and the watches that say so: `describedWatch.ts`. */
export const kept = new DescribedWatch<Project>()

/** What `described` kept, forgotten: for a writer that changes what it reads (the `.gitignore`, the settings). One folder, or every one. */
export function forgetDescribed(path?: string): void {
  if (path === undefined) kept.forgetAll()
  else kept.forget(path)
}

/**
 * What a project is called: the name of its folder.
 *
 * Read off the path on every list, never out of the row, and the `name` column
 * is now written once at insert and never read. That is the same decision
 * `epics`, `git` and `shared` make, for the reason this host keeps arriving at:
 * the disk is the truth and a stored copy is this host reporting what was true
 * when the project was added.
 *
 * ## Why a typed name is gone rather than merely defaulted
 *
 * It already defaulted to the folder. What it also allowed was a name that had
 * drifted from it — a project on this machine reads "Community portal" over a
 * folder called `hippos-portal`, and every sentence a module writes about that
 * project names one of the two while the person is looking at the other. The
 * user's ask was that they be the same thing, and the only way two things stay
 * the same is for there to be one of them.
 *
 * A renamed folder now renames the project, with nothing to keep in step.
 *
 * ## The cost, said out loud
 *
 * Two projects whose folders are both called `app` are two rows called `app`.
 * They were always allowed to share a name — a host refusing the second would
 * be a host with an opinion about somebody's filing — and the picker puts the
 * full path in the tooltip beside each one. `basename` is empty only at the
 * filesystem root, which is the one path nobody opens as a project, and that
 * falls back to the path itself.
 */
export function named(path: string): string {
  return basename(path) || path
}

/**
 * Whether this folder is under git — here, or anywhere above it.
 *
 * `.git` as either a directory or a file: the file form is a worktree or a
 * submodule, both of which are real repositories, and a check that only knew
 * about the directory would tell somebody working in a worktree that their
 * project has no history. This host runs out of worktrees itself.
 *
 * ## It walks up, and the first version of this did not
 *
 * Looking only at `<project>/.git` is wrong for the project this setting was
 * built for. A paper at `…/example/drafts/paper` has no
 * `.git` of its own, and sits several directories inside one. Under the narrower
 * check the host would have said "no git history here" and withheld the setting
 * from the one project whose papers most needed to be committed — while `notes`
 * had been writing a `.gitignore` into that same folder for months, because it
 * walks up and always has. Two programs disagreeing about whether somebody's
 * folder is in a repository, with one of them acting on it.
 *
 * The objection to walking up is real and is answered by WHERE the file goes,
 * not by refusing to look: the `.gitignore` is written at the PROJECT root and
 * never at the repository root. Git honours one in any directory, so the rule
 * reaches exactly this folder and nothing beside it — which is both the correct
 * scope and the smallest edit to somebody else's repository. Appending to a
 * `.gitignore` five levels up, covering work that has nothing to do with this,
 * would be the much larger thing to do uninvited. `notes` makes this argument
 * first and at length; this is the same conclusion, reached by finding it there.
 *
 * A folder with no `.git` anywhere above it gets nothing: there is no history
 * for a rule to mean anything to, and the screen says so in a sentence rather
 * than with a disabled control.
 */
export function hasGit(root: string): boolean {
  let at = resolve(root)
  for (;;) {
    try {
      statSync(resolve(at, '.git'))
      return true
    } catch {
      const up = resolve(at, '..')
      /* `resolve('/', '..')` is `/`, so the root of the filesystem is where this
         stops. A loop that tested only for a `.git` would not terminate there. */
      if (up === at) return false
      at = up
    }
  }
}

/**
 * Settle one project's id against its folder (protocol 2.1.0), and answer it.
 *
 * - A folder that is gone: nothing is read or written; the row keeps what it had.
 * - The folder carries a valid id that no other row holds: that is the id.
 * - It carries one another row holds — the folder is a COPY (`cp -r`, a clone
 *   or a worktree that carried the file). The OLDER row keeps the id; the newer
 *   folder is given a fresh one, its `project.json` rewritten (the only rewrite
 *   there is), and the terminal says so — and, once, that git tracks the file
 *   when it does, since ignoring a tracked file does not untrack it.
 * - No file, or one that does not parse: the row's id, or a fresh
 *   `crypto.randomUUID()`, written there — never into the home folder, and a
 *   folder that will not take the write keeps it in the database only.
 *
 * ## A file git tracks is never written
 *
 * With `.kehikot/` committed, every worktree and clone carries the one file. It
 * used to be rewritten for the folder met second, which changed a tracked file
 * in a branch just by opening it. Now that folder's id is kept in the database
 * (`keepId`, `projects.carries`), and it stays that id: the same at every start,
 * when the project it was a copy of is forgotten, and when a checkout changes
 * what the file says. The host finds it again after a move by the folder itself
 * (`isFolderOf`). A copy whose file is NOT tracked is rewritten as before, and
 * one untracked later is written then.
 */
export function identify(db: Database, id: number): string | null {
  const row = db.query<Placed, [number]>(`select ${PLACED} from projects where id = ?`).get(id)
  if (!row) return null
  if (!projectRootExists(row.path)) return row.uid
  const sameFolder = row.folder === null || folderIdentity(row.path) === row.folder
  vouch(db, row.id, row.path)
  const git = (): boolean => hasGit(row.path)
  const set = (project: number, uid: string | null) =>
    db.query('update projects set uid = ?, carries = null where id = ?').run(uid, project)

  const carried = readProjectId(row.path)
  if (carried !== null) {
    if (carried === row.uid) {
      if (row.carries !== null) set(row.id, carried)
      return carried
    }
    /* An id of this computer's own, or one that a checkout's file does not say any more: kept.
       In the recorded folder, or where the file says what it said (a worktree made again there). */
    const unchanged = row.carries === carried
    if (row.uid !== null && (sameFolder || unchanged) && ((sameFolder && unchanged) || !idFileIsOurs(row.path, git()))) {
      keepId(db, row.id, row.path, row.uid, carried)
      return row.uid
    }
    const holder = db.query<Row, [string, number]>('select id, name, path, uid from projects where uid = ? and id <> ?').get(carried, row.id)
    if (holder && holder.id < row.id) {
      const fresh = crypto.randomUUID()
      set(row.id, fresh)
      const written = keepId(db, row.id, row.path, fresh, carried)
      const kept = written === 'left' ? 'its project.json is in git, and was left as it is' : 'its project.json could not be rewritten'
      sayIdentity(
        `kehikko: ${row.path} carries the id of ${named(holder.path)} (${holder.path}) — a copy of it. ${holder.path} keeps the id; `
          + `${row.path} is a project of its own now, id ${fresh}${written === 'written' ? '' : ` (kept by this host only: ${kept})`}.`,
      )
      for (const path of [row.path, holder.path]) {
        if (git() && projectFileTracked(path)) {
          sayIdentity(
            `kehikko: git tracks ${path}/.kehikot/project.json. It should not be committed — every clone of it is taken for the same project. `
              + 'Untrack it with `git rm --cached .kehikot/project.json`.',
          )
        }
      }
      return fresh
    }
    if (holder) {
      /* This row is the older: it takes the id, and the newer is settled again
         — as the copy, if its folder still carries this id. */
      set(holder.id, null)
      set(row.id, carried)
      identify(db, holder.id)
      return carried
    }
    if (row.uid !== null) {
      sayIdentity(`kehikko: ${row.path} carries the id ${carried}, not the ${row.uid} this host had for it; it is known by the folder's now.`)
    }
    set(row.id, carried)
    return carried
  }

  const uid = row.uid ?? crypto.randomUUID()
  if (row.uid === null) set(row.id, uid)
  keepId(db, row.id, row.path, uid, null)
  return uid
}

/**
 * Keep a project's id where it may be kept: in its folder's `project.json`, or
 * — `left`, or refused — only here, with what the folder carries instead.
 */
function keepId(db: Database, id: number, path: string, uid: string, carried: string | null): 'left' | ReturnType<typeof writeProjectId> {
  const git = hasGit(path)
  const written = !isHome(path) && !idFileIsOurs(path, git) ? 'left' : writeProjectId(path, uid, git)
  db.query('update projects set carries = ? where id = ?').run(written === 'written' ? null : (carried ?? ''), id)
  return written
}

/**
 * Record that the folder at `path` is this project, by its identity on disk
 * (`projects.folder`): what tells the project's own folder from a ghost an
 * older host made at its path (`projectRoot.ts`). Written only when it changes.
 */
export function vouch(db: Database, id: number, path: string): void {
  const identity = folderIdentity(path)
  if (identity === null) return
  if (db.query('update projects set folder = ? where id = ? and (folder is null or folder <> ?)').run(identity, id, identity).changes) forgetDescribed(path)
}
