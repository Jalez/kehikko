import type { Database } from 'bun:sqlite'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, watch, writeFileSync, type FSWatcher } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'

import { LIMITS, ignoresKehikot, withKehikotIgnored, withoutKehikotIgnored } from 'kehikot-module-protocol'

import { createCanvas, listCanvases } from './canvases.ts'
import { baseBranchOf, onSettingsWritten, readBaseBranch, settingsFile } from '../git/baseBranch.ts'
import { showsSpaces, migrateHostData } from '../base/hostData.ts'
import { treeSwitched } from '../base/hostTree.ts'
import { migrateSpaces } from './spaces.ts'
import { migrateTree } from './treeMigration.ts'
import { scratchHost } from '../base/machineDirs.ts'
import { spaceStore } from '../base/spaceStore.ts'
import { bookmarks, type Bookmarks } from '../base/bookmarks.ts'
import { idFileIsOurs, isHome, mainFolderOf, projectFileTracked, readProjectId, sayIdentity, writeProjectId } from '../base/projectIdentity.ts'
import { folderIdentity, looksMadeByAHost, MISSING_SAID, projectRootExists, READ_ONLY_SAID, setReadOnlyRoots, setRecordedFolders } from '../base/projectRoot.ts'

export { MISSING_SAID, projectRootExists } from '../base/projectRoot.ts'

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

/** How many projects a person may have open. Far above anybody, low enough to bound a list. */
const PROJECTS_MAX = 200
const NAME_MAX = 60

/**
 * Every project, in the order they were added.
 *
 * `epics` is computed on every read rather than stored, and that is the same
 * decision `holdings.ts` makes about epic files: a directory can appear under a
 * project between one call and the next — somebody runs a tool that makes
 * epics, or clones something — and a stored boolean would be this host
 * reporting what was true when the project was added. It is one `statSync` per
 * project against a local disk.
 */
export function listProjects(db: Database): Project[] {
  return db
    .query<Row, []>(
      'select id, name, path, uid, followed_from, picked from projects order by rank, id',
    )
    .all()
    .map((row) => described(row))
}

/** Every project's folder as stored, without reading any of them: what the start asks git about first (`askGit`). */
export function projectPaths(db: Database): string[] {
  return db.query<{ path: string }, []>('select path from projects order by rank, id').all().map((row) => row.path)
}

/**
 * Whether a folder is one of the projects a person added here: yes or no.
 *
 * For a module's SERVER, which is handed a path by its own page and by agents
 * and cannot otherwise tell a project the person added from any folder on the
 * disk. It is asked one path and told one word — never the list, for the
 * reason `projects.pick` has no `projects.list` beside it: a module holding
 * the list has been handed a listing of the disk.
 *
 * The folder itself, not something inside it, and compared resolved: a link
 * to a project is that project, and `/a/project/../project` is too. A path
 * that is relative, too long, or names nothing answers no, in the same word
 * as a real folder that is not a project — so the answer says nothing about
 * what else is on the disk.
 */
export function isProject(db: Database, asked: unknown): boolean {
  return projectAt(db, asked) !== null
}

/** A folder resolved by the filesystem, or null when nothing is there. */
const resolvedFolder = (path: string): string | null => {
  try {
    return realpathSync(resolve(path))
  } catch {
    return null
  }
}

const askable = (asked: unknown): asked is string =>
  typeof asked === 'string' && asked.length > 0 && asked.length <= LIMITS.PATH && isAbsolute(asked)

/**
 * The project a folder is, by the rule `isProject` says, with its id (`uid`,
 * null for a project never identified), or null.
 */
export function projectAt(db: Database, asked: unknown): { uid: string | null; path: string } | null {
  if (!askable(asked)) return null
  const real = resolvedFolder(asked)
  if (real === null) return null
  const rows = db.query<{ path: string; uid: string | null }, []>('select path, uid from projects').all()
  /* A ghost at the path (`projectRoot.ts`) is not the project, so a module is not told to write in it. */
  const row = rows.find((one) => resolvedFolder(one.path) === real && projectRootExists(one.path))
  return row ? { uid: row.uid, path: row.path } : null
}

/**
 * The project that USED to be at a folder: a path in `project_paths` of a
 * project still here, compared as given, made absolute, resolved by the
 * filesystem, and through its parent (the folder at it is usually gone). The
 * newest `until` wins. Asked only once `isProject` said no, so a folder that is
 * itself a project now is never answered with where another one went; and a
 * project's own current path is never its former one. Says one project's
 * current path, never the list.
 */
export function formerProjectAt(db: Database, asked: unknown): { path: string; uid: string | null } | null {
  if (!askable(asked)) return null
  const wanted = new Set([asked, resolve(asked), throughParent(asked)])
  const real = resolvedFolder(asked)
  if (real !== null) wanted.add(real)
  const rows = db
    .query<{ former: string; path: string; uid: string | null }, []>(
      `select f.path as former, p.path as path, p.uid as uid
         from project_paths f join projects p on p.id = f.project_id
        order by f.until desc, f.rowid desc`,
    )
    .all()
  for (const row of rows) {
    if (!wanted.has(row.former) && !wanted.has(resolve(row.former))) continue
    if (wanted.has(row.path) || wanted.has(resolve(row.path))) continue
    return { path: row.path, uid: row.uid }
  }
  return null
}

/** What `GET /host/is-project` answers (protocol 2.3.0 adds `id` and `movedTo`). */
export type IsProjectAnswer =
  | { ok: true; project: true; id?: string }
  | { ok: true; project: false; missing: true; why: string }
  | { ok: true; project: false; movedTo: string; id?: string }
  | { ok: true; project: false }

/**
 * The answer for one asked path, in this order: a project whose folder is
 * gone (told so in a sentence rather than a bare no — not one a module may
 * write in); a project, with its id; a path a project had before it was
 * renamed or moved, with where it is now and its id, so a module's door can
 * follow it once — only reached when the folder at the path is not itself a
 * project, so an existing project always wins; and otherwise no. One project
 * at most is named, never the list.
 */
export function isProjectAnswer(db: Database, asked: unknown): IsProjectAnswer {
  if (isMissingProject(db, asked)) return { ok: true, project: false, missing: true, why: MISSING_SAID }
  const here = projectAt(db, asked)
  if (here) return { ok: true, project: true, ...(here.uid ? { id: here.uid } : {}) }
  const was = formerProjectAt(db, asked)
  if (was) return { ok: true, project: false, movedTo: was.path, ...(was.uid ? { id: was.uid } : {}) }
  return { ok: true, project: false }
}

/** What `GET /host/project-named` answers (protocol 2.134.0, `projectNamedResult`). */
export type ProjectNamedAnswer =
  | { ok: true; project: true; path: string; id?: string; name: string }
  | { ok: true; project: false; why: string }

/**
 * One project by its id, its folder or its exact name, case aside — never a prefix or a guess — for a module's
 * door that takes a project the way the host's own door does (protocol 2.134.0). A name two projects share is
 * refused with how to name it instead; a project whose folder is gone is said so. One project at most is named,
 * never the list: unlike the host's own door, a module is not handed the roster.
 */
export function projectNamedAnswer(db: Database, asked: unknown): ProjectNamedAnswer {
  if (typeof asked !== 'string' || !asked.trim() || asked.length > LIMITS.PATH) return { ok: true, project: false, why: 'Name the project: its folder, its name or its id.' }
  const named = asked.trim()
  const projects = listProjects(db)
  const trimmed = (path: string) => (path.length > 1 ? path.replace(/\/+$/, '') : path)
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
  const byName = projects.filter((one) => same(one.name, named))
  const found =
    projects.find((one) => one.uid === named)
    ?? projects.find((one) => isAbsolute(named) && trimmed(one.path) === trimmed(named))
    ?? (byName.length === 1 ? byName[0] : undefined)
  if (!found) {
    return { ok: true, project: false, why: byName.length > 1 ? `More than one project is called ${named}; name it by its folder.` : `${named} is not a project open in Kehikot.` }
  }
  if (found.missing) return { ok: true, project: false, why: `${found.name}: ${MISSING_SAID}` }
  return { ok: true, project: true, path: found.path, ...(found.uid ? { id: found.uid } : {}), name: found.name }
}

/**
 * Whether a path is a project a person added whose folder is now gone.
 *
 * `isProject` says no for it — a module must not write there, and the folder
 * cannot be resolved to compare anyway — so this is the second word that says
 * why: the path is the one stored, character for character once made absolute,
 * and nothing is at it. Only ever true for a path the asker already holds.
 */
export function isMissingProject(db: Database, asked: unknown): boolean {
  if (typeof asked !== 'string' || asked.length === 0 || asked.length > LIMITS.PATH || !isAbsolute(asked)) return false
  const rows = db.query<{ path: string }, []>('select path from projects').all()
  const wanted = new Set([resolve(asked), throughParent(asked)])
  return rows.some((row) => wanted.has(resolve(row.path)) && !projectRootExists(row.path))
}

/**
 * A path whose last folder is gone, with its parent resolved by the filesystem:
 * `/tmp/x` is stored as `/private/tmp/x` on a Mac, and the folder `x` cannot be
 * resolved any more to say so.
 */
function throughParent(asked: string): string {
  const full = resolve(asked)
  try {
    return join(realpathSync(dirname(full)), basename(full))
  } catch {
    return full
  }
}

/** One project by id, or null. */
export function projectById(db: Database, id: number): Project | null {
  const row = db
    .query<Row, [number]>(
      'select id, name, path, uid, followed_from, picked from projects where id = ?',
    )
    .get(id)
  return row ? described(row) : null
}

/**
 * Only the folder of a project, from its row: nothing read off the disk. For a caller that wants the path and
 * not the project as the page sees it — `projectById` reads several files (and walks up for `.git`) to say that.
 */
export function projectPathById(db: Database, id: number): string | null {
  return db.query<{ path: string }, [number]>('select path from projects where id = ?').get(id)?.path ?? null
}

/** A project's row, as stored. */
type Row = { id: number; name: string; path: string; uid: string | null }

/** A row with what tells its folder from another carrying the same file (`identify`). */
type Placed = Row & { folder: string | null; carries: string | null }
const PLACED = 'id, name, path, uid, folder, carries'

/*
 * What `described` read of the disk, kept until the folder says it changed (#611, #625). Every project lookup describes
 * the project — its path, its place, its notices, each Inbox entry, every parent the orchestrator watch looks at — and
 * each description read the folder synchronously: a stat, a listing (the ghost check), a walk up for `.git`, the
 * `.gitignore`, a realpath, the settings. On the person's machine that was a third of the time frozen, in stalls of one
 * to two seconds every ten.
 *
 * So a description is kept per project folder and dropped when a watch of that folder (not recursive: a file or
 * folder at its top made, removed or renamed — `.git`, `.kehikot`, `.gitignore`, the folder itself gone) or of its
 * settings folder hears anything, when the store's version of the project moves (a space made or removed: `epics`),
 * and when a writer here changes what it read (`forgetDescribed`: the `.gitignore`, the base branch). A folder that
 * cannot be watched (missing, unreadable) is kept for this turn of the loop only, as before.
 */
const kept = new Map<string, { key: string; project: Project; at: number }>()
const watching = new Map<string, FSWatcher[]>()
const turnOnly = new Set<string>()
let clearing = false
/** The longest a description is kept even when no watch said anything: a watch that misses (a network volume) costs a minute, not forever. */
export const DESCRIBED_FOR_MS = 60_000

onSettingsWritten((root) => forgetPath(root))

function forgetPath(path: string): void {
  kept.delete(path)
  for (const one of watching.get(path) ?? []) {
    try {
      one.close()
    } catch {
      /* Closed already. */
    }
  }
  watching.delete(path)
}

/** What `described` kept, forgotten: for a writer that changes what it reads (the `.gitignore`, the settings). One folder, or every one. */
export function forgetDescribed(path?: string): void {
  if (path !== undefined) return forgetPath(path)
  for (const one of [...new Set([...kept.keys(), ...watching.keys()])]) forgetPath(one)
}

/** Watch a project folder (and its settings folder) for what drops its description; false when the folder cannot be watched. */
function watchFor(path: string): boolean {
  if (watching.has(path)) return true
  const watchers: FSWatcher[] = []
  const settings = settingsFile(path)
  /* And where git keeps origin's default branch, when it is there (`originDefault`). */
  /* `.kehikot` too: its settings folder made later is heard there, and the next description watches it. */
  for (const dir of [path, join(path, '.kehikot'), settings ? dirname(settings) : null, join(path, '.git', 'refs', 'remotes', 'origin')]) {
    if (!dir) continue
    try {
      const watcher = watch(dir, { persistent: false }, () => forgetPath(path))
      watcher.on('error', () => forgetPath(path))
      watchers.push(watcher)
    } catch {
      /* The settings folder may not be there yet: a base branch set later is a write here (`forgetDescribed`). */
      if (dir === path) {
        for (const one of watchers) one.close()
        return false
      }
    }
  }
  /* A watch of a folder says nothing when the folder itself is removed or renamed: its parent's watch does. */
  try {
    const name = basename(path)
    const parent = watch(dirname(path), { persistent: false }, (_event, changed) => {
      if (changed === null || changed === undefined || String(changed) === name) forgetPath(path)
    })
    parent.on('error', () => forgetPath(path))
    watchers.push(parent)
  } catch {
    /* No parent to watch (the filesystem's root): the folder's own watch is what there is. */
  }
  watching.set(path, watchers)
  return true
}

/** A row as the page and the agents see it: read off the disk once, then kept until the folder changes. A copy each time. */
function described(row: Row & { followed_from?: string | null; picked?: number | null }): Project {
  /* The store's version of the project too: a space made or removed moves it (`holdsEpics`). */
  const key = JSON.stringify([row.id, row.name, row.uid, row.followed_from ?? null, row.picked ?? null, spaceStore.version(row.path), process.env.HOME ?? null])
  const held = kept.get(row.path)
  const now = Date.now()
  if (held && held.key === key && now - held.at < DESCRIBED_FOR_MS) return { ...held.project }
  const project = describedNow(row)
  kept.set(row.path, { key, project, at: now })
  if (!watchFor(row.path)) {
    turnOnly.add(row.path)
    if (!clearing) {
      clearing = true
      setImmediate(() => {
        for (const one of turnOnly) if (!watching.has(one)) kept.delete(one)
        turnOnly.clear()
        clearing = false
      })
    }
  }
  return { ...project }
}

function describedNow({ followed_from, picked, ...row }: Row & { followed_from?: string | null; picked?: number | null }): Project {
  const missing = !projectRootExists(row.path)
  /* A folder that is gone has no history of its own; walking up from it would
     answer for whatever folder it used to sit in. */
  const git = !missing && hasGit(row.path)
  return {
    ...row,
    followed: followed_from ?? null,
    name: named(row.path),
    epics: !missing && holdsEpics(row.path),
    git,
    shared: missing ? false : sharesKehikot(row.path),
    missing,
    uid: row.uid,
    baseBranch: missing ? null : git ? baseBranchOf(row.path).branch : readBaseBranch(row.path),
    ...(!missing && treeSwitched(row.path) ? { storage: 'tree' as const } : {}),
    /* The fallback only: a home folder the person picked is a project like any other. */
    ...(isHome(row.path) && !picked ? { home: true as const } : {}),
  }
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

/** Whether a folder brings its own epics. Not every project does — see `addProject`. */
export function holdsEpics(root: string): boolean {
  try {
    return showsSpaces(resolve(root))
  } catch {
    return false
  }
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
 * built for. The thesis is at `…/CS-DEGREE/05_drafts/thesis_latex`, has no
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
 * Whether this project's `.kehikot/` is in its history rather than ignored.
 *
 * The `.gitignore` is the truth and this reads it, so what the checkbox shows
 * is what the file says. A missing or unreadable `.gitignore` is not ignoring
 * anything, which is `true` — shared — and is the honest reading: git needs a
 * rule to ignore a path, and the absence of a file is the absence of a rule.
 */
export function sharesKehikot(root: string): boolean {
  try {
    return !ignoresKehikot(readFileSync(resolve(root, GITIGNORE), 'utf8'))
  } catch {
    return true
  }
}

/** The file this host will write, and the only one it will. */
const GITIGNORE = '.gitignore'

export type Forgotten =
  | { ok: true; project: Project; canvases: number }
  | { ok: false; why: string; status: number }

/**
 * Stop holding a folder as a project.
 *
 * ## It deletes nothing on disk, and that is the whole design
 *
 * The ask was "deleting should only erase the `.kehikot` folder from that
 * particular folder". It does not, and the reason is a change made an hour
 * before it was asked for: papers moved INTO `.kehikot/`. Erasing that folder
 * now deletes the person's thesis along with their checklists — a `main.tex`,
 * its chapters and its figures, from a control whose label says "project".
 *
 * That is not a refusal to build it. It is a refusal to put it behind THIS
 * word. Forgetting a project and erasing a project's material are two different
 * decisions with two different worst cases, and the one that cannot be undone
 * does not get to ride along with the one that can. What this does is undo the
 * add: the folder stops being a project, and everything in it — `.kehikot/`
 * included — is exactly as it was.
 *
 * ## What it DOES delete
 *
 * The project's kehikot, by `on delete cascade`, and their placements with
 * them. That is the arrangement of containers on a canvas, which somebody
 * built by hand and cannot get back, so this is destructive enough to be armed
 * rather than pressed — see the header control — and the count comes back so
 * the page can say how many before anyone commits to it.
 *
 * Adding the folder again gives a project with no kehikot and every module's
 * material still in place, which is the honest shape of "undo": what was on
 * disk survives, what this host was keeping does not.
 */
export function forgetProject(db: Database, id: number): Forgotten {
  const project = projectById(db, id)
  if (!project) return { ok: false, why: 'There is no project by that id.', status: 404 }

  /* Counted before the delete, because after it there is nothing to count and a
     number read afterwards would always be zero. */
  const canvases =
    db.query<{ n: number }, [number]>('select count(*) as n from canvases where project_id = ?').get(id)?.n ?? 0

  db.query('delete from projects where id = ?').run(id)
  return { ok: true, project, canvases }
}

export type Shared = { ok: true; project: Project } | { ok: false; why: string; status: number }

/**
 * Put this project's `.kehikot/` into its history, or take it out again.
 *
 * ## Why the host does this and the modules no longer do
 *
 * Four modules used to write that rule — notes, checklist and journeys each
 * called `withKehikotIgnored` the first time they created their folder, and
 * learning's migration did it a fourth time. That is four programs with an
 * opinion about one line in somebody else's repository, none of them able to
 * take it back, and no way for the person to say otherwise. It was also
 * invisible: the rule appeared the first time a module happened to save
 * something, which is not a moment anybody witnesses.
 *
 * One writer, and it is the host, because the host is what knows the project.
 * A module knows a `projectPath` it was handed; the host is where a project is
 * added, named, opened and listed, and where a person is already looking when
 * they want to decide something about it.
 *
 * ## What it refuses
 *
 * A folder with no git history. There is no `.gitignore` worth writing where
 * there is no history to keep something out of, and writing one anyway would
 * leave a file behind that does nothing and explains nothing.
 *
 * ## What it does NOT do
 *
 * It does not `git add` anything, and it does not touch the index. Turning
 * sharing on makes the files visible to git; whether they are committed is the
 * person's decision, made with their own tools, in their own history, under
 * their own name. A host that committed on somebody's behalf would be writing
 * that history for them.
 */
export function shareKehikot(db: Database, id: number, shared: boolean): Shared {
  const project = projectById(db, id)
  if (!project) return { ok: false, why: 'There is no project by that id.', status: 404 }
  if (project.missing) return { ok: false, why: `${MISSING_SAID} Its .gitignore was not touched.`, status: 409 }
  if (project.home) return { ok: false, why: `${READ_ONLY_SAID} Its .gitignore was not touched.`, status: 409 }
  if (!project.git) {
    return {
      ok: false,
      why: `${project.name} has no git history of its own, so there is nothing here to keep out of one.`,
      status: 409,
    }
  }

  const file = resolve(project.path, GITIGNORE)
  let before = ''
  try {
    before = readFileSync(file, 'utf8')
  } catch {
    /* No `.gitignore` yet. Turning sharing ON has nothing to do — the absence
       of a rule is already the absence of an ignore — and turning it OFF makes
       the file, which is the one case where this host creates one. */
    if (shared) return { ok: true, project: { ...project, shared: true } }
  }

  const after = shared ? withoutKehikotIgnored(before) : withKehikotIgnored(before)
  /* Written only when it would change, so that pressing a checkbox that is
     already in the position you pressed it into does not put a modified file in
     somebody's `git status`. */
  if (after !== before) {
    try {
      writeFileSync(file, after, 'utf8')
      forgetDescribed()
    } catch (error) {
      return { ok: false, why: `That .gitignore could not be written: ${(error as Error).message}`, status: 500 }
    }
  }
  return { ok: true, project: { ...project, shared } }
}

export type Added =
  | { ok: true; project: Project; already: boolean; relinked?: boolean }
  | { ok: false; why: string; status: number }

/**
 * Add a project, given a folder.
 *
 * ## The refusals
 *
 * This is where a string from a page becomes a path this host will later read
 * files under, so the string is made absolute, resolved by the filesystem, and
 * checked to BE a directory before it is stored — and what is stored is what it
 * resolved to, not what was typed. A path that does not exist is refused rather
 * than remembered hopefully: a project pointing at nothing would report no
 * epics, and "no epics" is a sentence this host works hard to keep honest.
 *
 * ## A project with no epics is not an error
 *
 * The user's thesis lives in a folder with `main.tex`, `chapters/` and
 * `references.bib` and no `.kehikot/host/epics` anywhere in it. A kehikko there is a
 * perfectly good kehikko — it is where the writing modules go — and it honestly
 * has no epics to pick. Refusing that folder would be this host insisting that
 * work it cannot index is not work. So `epics` is reported and never required,
 * and the header says there are none rather than drawing an empty picker that
 * looks broken.
 *
 * ## It comes with a kehikko
 *
 * A project with no kehikot has nothing to open, and the header would show an
 * empty dropdown over a blank canvas. Somebody who has just pressed "add a
 * project" has said what they want; making them press "new kehikko" as well is
 * a step the program could take itself. Nothing is PLACED on it — see `App.tsx`
 * on why a registration appearing is never a licence to arrange a canvas for
 * somebody.
 */
export function addProject(
  db: Database,
  asked: string,
  name?: string,
  /**
   * Whether to make it a first kehikko as well.
   *
   * True for every press of "add a project", which is the case the paragraph
   * above is about. False in exactly one place: `adopt`, seeding the first
   * project on a database that already has kehikot waiting to be filed into it.
   * Those three ARE its kehikot; adding a fourth empty one beside them would be
   * the migration leaving a stray behind, and the person would open their
   * project to find a blank canvas in front of the work they had arranged.
   */
  alsoAKehikko = true,
  /**
   * Whether a person picked this folder. False in exactly one place: `adopt`
   * falling back to the home folder on a host nobody has told anything. A
   * folder nobody picked is read and never written; picking it later (this
   * function again, with the default) lifts that.
   */
  chosen = true,
): Added {
  if (typeof asked !== 'string' || !asked || asked.length > LIMITS.PATH || asked.includes('\0')) {
    return { ok: false, why: 'A project is named by one absolute path.', status: 400 }
  }
  if (!isAbsolute(asked)) {
    return {
      ok: false,
      why: 'A project is an absolute path. A relative one would be resolved against wherever this server happens to have been started, which is not a place anybody chose.',
      status: 400,
    }
  }

  const found = folderAt(asked)
  if (!found.ok) return found
  const real = found.real

  /* A legacy `data/epics` / `data/state` moves under `.kehikot/host/` the
     moment the folder becomes (or is re-added as) a project — see
     `hostData.ts`. Never overwrites; a folder with both keeps both. */
  if (chosen) {
    migrateHostData(real)
    migrateSpaces(real)
    migrateTree(real)
  }

  /* Already open. Not an error and not a second row: the person picked the
     folder they are already in, most likely because they could not tell from
     the browser that it was already a project. They get the one that exists. */
  const standing = db.query<{ id: number }, [string]>('select id from projects where path = ?').get(real)
  if (standing) {
    /* The person picked this very folder: it is the project, even holding
       nothing but `.kehikot/` (`projectRoot.ts`). */
    vouch(db, standing.id, real)
    if (chosen) {
      db.query('update projects set picked = 1 where id = ? and picked is null').run(standing.id)
      migrateHostData(real)
      migrateSpaces(real)
      migrateTree(real)
    }
    identify(db, standing.id)
    keepBookmark(db, standing.id)
    const project = projectById(db, standing.id)
    if (project) return { ok: true, project, already: true }
  }

  /* A folder carrying the id of a project this host knows is that project,
     moved or renamed: the row is pointed here, and its kehikot and Inbox
     history come with it. Unless the project is still where it was, carrying
     the same id — then this folder is a COPY of it (`cp -r`), and is added as a
     project of its own with a fresh id, below. */
  const moved = movedHere(db, real)
  if (moved !== null) {
    const there = relinkProject(db, moved, real)
    if (!there.ok) return there
    keepBookmark(db, moved)
    return { ok: true, project: projectById(db, moved) ?? there.project, already: true, relinked: true }
  }

  const total = db.query<{ n: number }, []>('select count(*) as n from projects').get()?.n ?? 0
  if (total >= PROJECTS_MAX) {
    return {
      ok: false,
      why: `This host holds ${PROJECTS_MAX} projects, which is already more than anybody meant.`,
      status: 409,
    }
  }

  /* Written so the column is never null, and never read again: `named` answers
     that question off the path, on every list. The `name` argument is still
     accepted and still tidied, because a caller passing one is not an error and
     refusing it would break a door over a field nothing depends on. */
  const label = tidy(name) ?? named(real)

  const row = db
    .query<{ id: number }, [string, string, number | null]>(
      'insert into projects (name, path, rank, picked) values (?, ?, (select coalesce(max(rank), 0) + 1 from projects), ?) returning id',
    )
    .get(label, real, chosen ? 1 : null)
  if (!row) return { ok: false, why: 'The project was not written.', status: 500 }

  /* Its id: adopted from the folder, or minted and written there. A copy of
     a project still in place is given a fresh one here — see `identify`. */
  identify(db, row.id)
  /* Its `.kehikot` now there (the id file), a new project is born on the tree (protocol 2.136.0). */
  if (chosen) migrateTree(real)
  keepBookmark(db, row.id)
  if (alsoAKehikko) createCanvas(db, 'kehikko', row.id)
  const project = projectById(db, row.id)
  if (!project) return { ok: false, why: 'The project was not written.', status: 500 }
  return { ok: true, project, already: false }
}

/**
 * Make sure there is a project, and that no kehikko is orphaned outside one.
 *
 * Run once at startup, before anything is served. Two jobs, and the second is
 * the migration.
 *
 * ## The seed
 *
 * `KEHIKOT_SEED_PROJECT` says where this host's epics come from. `run.sh` defaults it and says so in the terminal, and an existing setup
 * has to keep starting — a host that suddenly had no projects would be a
 * regression a person meets before they meet the feature. So on a database with
 * no projects in it, that directory becomes the first one.
 *
 * With no `KEHIKOT_SEED_PROJECT` and no projects, the seed is the person's home
 * folder. That is a guess and it is deliberately a visible one: home certainly
 * exists, it holds no `.kehikot/host/epics`, so the header says there are no epics here
 * — which is true — and "add a project" is one press away. The alternative was
 * leaving canvases in no project at all, and a kehikko no dropdown lists is
 * work somebody cannot reach.
 *
 * ## The adoption
 *
 * Every canvas written before projects existed has `project_id` NULL. They go
 * to the FIRST project — the seed — because on the run where this matters
 * there is only one, and it is where their epics came from.
 */
export function adopt(
  db: Database,
  env: Record<string, string | undefined> = process.env,
): { seeded: Project | null; adopted: number } {
  let projects = listProjects(db)
  /* Read BEFORE the seed is added, because whether the seed needs a kehikko of
     its own depends on whether these are about to become its kehikot. */
  const orphans = listCanvases(db).filter((canvas) => canvas.project === null)

  if (!projects.length) {
    const named = env.KEHIKOT_SEED_PROJECT
    const chosen = !!named && existsSync(named)
    if (chosen) {
      /* A seed that cannot be added is not fatal. The host starts, the header
         says there is no project, and "add a project" still works — a far better
         state than refusing to serve a page. */
      if (addProject(db, named, undefined, orphans.length === 0).ok) projects = listProjects(db)
    } else if (scratchHost(env)) {
      /* A test or scratch host with nothing told: no real folder is a project. */
      console.warn(
        'kehikko: a scratch host (machine directories under a temp folder, or KEHIKOT_SCRATCH=1) with no KEHIKOT_SEED_PROJECT opens no project. Pick one.',
      )
    } else if (addProject(db, env.HOME || homedir(), undefined, orphans.length === 0, false).ok) {
      /* The home folder is opened so there is a canvas, but nobody picked it:
         read, never written (`projectRoot.ts`). */
      projects = listProjects(db)
    }
  }

  /* A folder renamed or moved while this host was not running is found again
     by its bookmark before anything is read or written at the old path — see
     `followProjects`. Thorough at start: also a project whose old path now
     holds some other folder, and every bookmark refreshed. */
  if (projects.length && followProjects(db, { thorough: true }).length) projects = listProjects(db)

  /* Every project this host already knows gets its legacy epics and state brought
     under `.kehikot/host/` at startup, so a project added before the move
     reads the same epics after it. See `hostData.ts`. */
  for (const project of projects) {
    if (project.missing) continue
    migrateHostData(project.path)
    migrateSpaces(project.path)
    migrateTree(project.path)
  }
  /* Every project's id, oldest first, so that of two folders carrying one id
     the project added first keeps it. See `identify`. */
  identifyAll(db)
  if (projects.length) projects = listProjects(db)

  const first = projects[0] ?? null
  if (!first) return { seeded: null, adopted: 0 }

  for (const orphan of orphans) {
    db.query('update canvases set project_id = ? where id = ?').run(first.id, orphan.id)
  }
  return { seeded: first, adopted: orphans.length }
}

/**
 * Whether a path is inside one of a set of roots.
 *
 * Exported because two callers need the same answer and a second implementation
 * of a containment check is a second thing that can be wrong. Compared with a
 * trailing separator, because `/Users/x/Projects-old` starts with
 * `/Users/x/Projects` and is not inside it — the off-by-one that turns a prefix
 * check into a way out.
 */
export function within(path: string, roots: readonly string[]): boolean {
  return roots.some((root) => path === root || path.startsWith(root.endsWith(sep) ? root : root + sep))
}

function tidy(name: string | undefined): string | null {
  if (typeof name !== 'string') return null
  const trimmed = name.trim().slice(0, NAME_MAX)
  return trimmed || null
}

/**
 * A folder a person named, made absolute, resolved and checked to be one: the
 * refusals `addProject` and `locateProject` share, so neither grows a weaker copy.
 */
function folderAt(asked: string): { ok: true; real: string } | { ok: false; why: string; status: number } {
  let real: string
  try {
    real = realpathSync(resolve(asked))
  } catch {
    return { ok: false, why: 'There is no folder at that path.', status: 400 }
  }
  try {
    if (!statSync(real).isDirectory()) {
      return { ok: false, why: 'That is a file. A project is a folder.', status: 400 }
    }
  } catch {
    return { ok: false, why: 'There is no folder at that path.', status: 400 }
  }
  return { ok: true, real }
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
 * Whether the folder at `real` is this project's, wherever it is: its file
 * says the project's id, or — for a project whose id is only here — it carries
 * what the project's folder carried and is the very folder that was recorded.
 */
function isFolderOf(row: Placed, real: string): boolean {
  const carried = readProjectId(real)
  if (carried === null) return false
  if (carried === row.uid) return true
  return row.carries === carried && row.folder !== null && folderIdentity(real) === row.folder
}

/**
 * Whether a folder carrying a project's id is only a git worktree of it: the
 * file is committed, so the checkout of a branch carries it too. A project
 * whose folder is gone is never taken to be there — its kehikkos and its spaces
 * would move into a branch. Its own folder, moved, is the one recorded.
 */
function worktreeOf(row: Placed, real: string): boolean {
  const main = mainFolderOf(real)
  if (main === null || (row.folder !== null && folderIdentity(real) === row.folder)) return false
  return main === row.path || (row.uid !== null && readProjectId(main) === row.uid)
}

/** The project whose folder this is, moved or renamed: one that is not where it was any more. */
function movedHere(db: Database, real: string): number | null {
  const carried = readProjectId(real)
  if (carried === null) return null
  const rows = db.query<Placed, [string, string]>(`select ${PLACED} from projects where uid = ? or carries = ? order by id`).all(carried, carried)
  const row = rows.find((one) => isFolderOf(one, real) && !worktreeOf(one, real) && !(projectRootExists(one.path) && isFolderOf(one, one.path)))
  return row?.id ?? null
}

/** Every project's id, oldest row first. Run at startup, by `adopt`. */
export function identifyAll(db: Database): void {
  for (const { id } of db.query<{ id: number }, []>('select id from projects order by id').all()) identify(db, id)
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

/**
 * Hand the guard in `projectRoot.ts` this database's record of each project's
 * folder, so a ghost at a project's path is missing for every write and on
 * every list. Called once, by the server, as soon as the database is open.
 */
export function knowFolders(db: Database): void {
  const asked = db.query<{ folder: string | null }, [string]>('select folder from projects where path = ?')
  const unpicked = db.query<{ picked: number | null }, [string]>('select picked from projects where path = ?')
  setReadOnlyRoots((root) => {
    try {
      const row = unpicked.get(root)
      return !!row && !row.picked && isHome(root)
    } catch {
      return false
    }
  })
  setRecordedFolders((root) => {
    try {
      const row = asked.get(root)
      return row ? row.folder : undefined
    } catch {
      /* A database closed under us knows no projects. */
      return undefined
    }
  })
  /* What tells a ghost changed: every kept description is read again (`described`). */
  forgetDescribed()
}

export type Relinked = { ok: true; project: Project } | { ok: false; why: string; status: number; anyway?: boolean }

/**
 * Point a project at the folder it is in now, keeping everything keyed by its
 * row — its kehikot, their placements and its Inbox history, none of which
 * store the path. The path it had is kept in `project_paths`, with when.
 * Refused when another project is already that folder.
 */
export function relinkProject(db: Database, id: number, real: string): Relinked {
  const row = db.query<Row, [number]>('select id, name, path, uid from projects where id = ?').get(id)
  if (!row) return { ok: false, why: 'There is no project by that id.', status: 404 }
  if (row.path !== real) {
    const other = db.query<{ id: number }, [string, number]>('select id from projects where path = ? and id <> ?').get(real, id)
    if (other) {
      return { ok: false, why: `That folder is already a project here: ${named(real)}. Forget one of the two first.`, status: 409 }
    }
    db.transaction(() => {
      db.query('insert into project_paths (project_id, path, until) values (?, ?, ?)').run(id, row.path, new Date().toISOString())
      db.query('update projects set path = ?, folder = ? where id = ?').run(real, folderIdentity(real), id)
    })()
  }
  const project = projectById(db, id)
  return project ? { ok: true, project } : { ok: false, why: 'The project was not written.', status: 500 }
}

/** The paths a project was relinked away from, newest first. */
export function formerPaths(db: Database, id: number): { path: string; until: string }[] {
  return db
    .query<{ path: string; until: string }, [number]>(
      'select path, until from project_paths where project_id = ? order by until desc, rowid desc',
    )
    .all(id)
}

/** The start of every refusal `locateProject` gives, on the page as it is here. */
export const NOT_THIS_PROJECT = "That folder isn't this project:"

/**
 * "Locate…": the person says where a project's folder went.
 *
 * The folder must carry the project's own id — that is what makes it the same
 * project rather than a folder that happens to be called the same. A folder
 * with no id, or another id, is refused in a sentence. A project that never
 * had an id (it was gone before this host first looked) has nothing to compare
 * with, so the refusal offers a second step, `anyway`, that takes the folder on
 * the person's word — unless the folder is another project this host knows.
 */
export function locateProject(db: Database, id: number, asked: unknown, anyway = false): Relinked {
  const row = db.query<Placed, [number]>(`select ${PLACED} from projects where id = ?`).get(id)
  if (!row) return { ok: false, why: 'There is no project by that id.', status: 404 }
  if (typeof asked !== 'string' || !asked || asked.length > LIMITS.PATH || asked.includes('\0') || !isAbsolute(asked)) {
    return { ok: false, why: 'A folder is named by one absolute path.', status: 400 }
  }
  const found = folderAt(asked)
  if (!found.ok) return found
  const real = found.real
  const carried = readProjectId(real)

  /* The folder at the project's path holds nothing but `.kehikot/`, made there
     by an older host after the person moved their files away (`projectRoot.ts`):
     the id it carries may have been minted INTO that leftover, so a folder with
     no id at all is not refused on it — it is taken on the person's word. */
  const ghost = isDirectory(row.path) && !projectRootExists(row.path)

  if (carried !== null && row.carries === carried && !isFolderOf(row, real)) {
    /* It says what the project's folder said, and so does every checkout of the repository: only the person can tell. */
    const other = db.query<Row, [string, number]>('select id, name, path, uid from projects where path = ? and id <> ?').get(real, id)
    if (other) return { ok: false, why: `${NOT_THIS_PROJECT} it is ${named(other.path)}, another project here.`, status: 409 }
    if (!anyway) {
      return {
        ok: false,
        why: `${NOT_THIS_PROJECT} the id of ${named(row.path)} is kept on this computer and not in its folder, so this host cannot tell one checkout from another. Use the folder anyway only if you are sure it is the one.`,
        status: 409,
        anyway: true,
      }
    }
  } else if (row.uid !== null && carried === null && ghost) {
    if (!anyway) {
      return {
        ok: false,
        why: `${NOT_THIS_PROJECT} it has no Kehikot id, and the folder at ${row.path} holds nothing but what an older Kehikot left there, so this host cannot tell. Use the folder anyway only if you are sure it is the one.`,
        status: 409,
        anyway: true,
      }
    }
  } else if (row.uid !== null) {
    if (!isFolderOf(row, real)) {
      const other = carried === null ? null : db.query<Row, [string]>('select id, name, path, uid from projects where uid = ?').get(carried)
      const why =
        carried === null
          ? `it has no Kehikot id (.kehikot/project.json), and ${named(row.path)} has one.`
          : other
            ? `it is ${named(other.path)}, another project here.`
            : 'it carries a different Kehikot id.'
      return { ok: false, why: `${NOT_THIS_PROJECT} ${why}`, status: 409 }
    }
  } else {
    const other = carried === null ? null : db.query<Row, [string, number]>('select id, name, path, uid from projects where uid = ? and id <> ?').get(carried, id)
    if (other) return { ok: false, why: `${NOT_THIS_PROJECT} it is ${named(other.path)}, another project here.`, status: 409 }
    if (!anyway) {
      return {
        ok: false,
        why: `${NOT_THIS_PROJECT} ${named(row.path)} never had a Kehikot id to compare it with, so this host cannot tell. Use the folder anyway only if you are sure it is the one.`,
        status: 409,
        anyway: true,
      }
    }
  }

  const moved = relinkProject(db, id, real)
  if (!moved.ok) return moved
  /* The person said this folder is the project: it is, whatever it holds. */
  vouch(db, id, real)
  identify(db, id)
  keepBookmark(db, id)
  const project = projectById(db, id)
  return project ? { ok: true, project } : { ok: false, why: 'The project was not written.', status: 500 }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/**
 * Mint a project's bookmark again and keep it (`bookmarks.ts`): when its
 * folder is there and is the project — it carries the project's id, or none
 * yet. A folder carrying another id is not bookmarked as this one. Quietly
 * nothing off macOS.
 */
export function keepBookmark(db: Database, id: number, marks: Bookmarks | null = bookmarks()): void {
  if (!marks) return
  const row = db.query<Placed, [number]>(`select ${PLACED} from projects where id = ?`).get(id)
  if (!row || !projectRootExists(row.path)) return
  if (row.uid !== null && readProjectId(row.path) !== null && !isFolderOf(row, row.path)) return
  const minted = marks.mint(row.path)
  if (minted) db.query('update projects set bookmark = ? where id = ?').run(minted, id)
}

/** A project this host followed to where its folder went. */
export interface Followed {
  id: number
  from: string
  to: string
}

/**
 * Find projects whose folders were renamed or moved, by their bookmarks, and
 * relink each to where it is now — the same path as "Locate…": the path is
 * updated, the old one kept in `project_paths`, and the caller wakes the pages.
 *
 * Only for a project with an id, and only when the folder the bookmark points
 * at carries that same id: what a bookmark resolves to is a path nobody has
 * checked, so nothing is read there but `.kehikot/project.json` and nothing is
 * ever written there before the id matches. Refused, and left missing, when it
 * resolves to a folder in the Trash, to the home folder, to a folder another
 * project here already is, or to one that carries another id or none (deleted
 * and re-made, re-cloned, or something else entirely). Never makes a folder.
 *
 * Every pass looks at the projects whose folder is gone. A `thorough` one (at
 * start) also looks at a project whose path holds a folder that is not it —
 * the project moved away and something else was put where it was — and mints
 * a bookmark for every project that has none or whose bookmark resolved stale.
 */
export function followProjects(
  db: Database,
  { thorough = false, marks = bookmarks() }: { thorough?: boolean; marks?: Bookmarks | null } = {},
): Followed[] {
  if (!marks) return []
  const followed: Followed[] = []
  const rows = db
    .query<Placed & { bookmark: Uint8Array | null }, []>(`select ${PLACED}, bookmark from projects order by id`)
    .all()
  for (const row of rows) {
    /* Described as there and watched since, with nothing heard: still there, without a `stat` every few seconds. */
    if (!thorough && watching.has(row.path) && kept.get(row.path)?.project.missing === false) continue
    const here = projectRootExists(row.path)
    /* Seen gone just now: what was kept of it is not waited on from its watch (`described`). */
    if (!here && kept.get(row.path)?.project.missing === false) forgetPath(row.path)
    if (here && !thorough) continue
    const resolved = row.bookmark ? marks.resolve(row.bookmark) : null
    /* Still where it was, carrying its own id (or one not settled yet): the
       folder is the project. Only a bookmark to mint, or one to mint again. */
    const stays = here && (row.uid === null || isFolderOf(row, row.path))
    const to = stays || row.uid === null ? null : (resolved ? followable(db, row, resolved.path) : null) ?? (here ? null : elsewhere(db, row, thorough))
    if (to === null) {
      if (stays && (!resolved || resolved.stale || realOf(resolved.path) !== row.path)) keepBookmark(db, row.id, marks)
      continue
    }
    const moved = relinkProject(db, row.id, to)
    if (!moved.ok) continue
    db.query('update projects set followed_from = ? where id = ?').run(row.path, row.id)
    keepBookmark(db, row.id, marks)
    followed.push({ id: row.id, from: row.path, to })
    sayIdentity(`kehikko: ${named(row.path)} was moved to ${to} (it was at ${row.path}); this host followed it.`)
  }
  return followed
}

/** Where a bookmark resolved, if it may be followed there: a real folder that is the project's (`isFolderOf`), and not a worktree of it. */
function followable(db: Database, row: Placed, resolved: string): string | null {
  const real = realOf(resolved)
  if (real === null || real === row.path) return null
  try {
    if (!statSync(real).isDirectory()) return null
  } catch {
    return null
  }
  if (real.split(sep).some((part) => part === '.Trash' || part === '.Trashes')) return null
  if (isHome(real)) return null
  if (!isFolderOf(row, real) || worktreeOf(row, real)) return null
  /* A folder an older host made (nothing in it but `.kehikot/`, born with it)
     carries the id only because a host wrote it there; the files are not in it.
     CoreFoundation resolves a bookmark to one re-made at the old path. The
     project's own folder, moved, is the folder this host recorded, and is
     followed whatever it holds. */
  if (looksMadeByAHost(real) && folderIdentity(real) !== row.folder) return null
  const other = db.query<{ id: number }, [string, number]>('select id from projects where path = ? and id <> ?').get(real, row.id)
  return other ? null : real
}

/**
 * Where else a project whose bookmark leads nowhere useful may be: a path it
 * had before (`project_paths`), newest first, and — in a `thorough` pass, at
 * start — a folder beside its old one, the way a person moves their files
 * into a sibling folder. Each held to `followable`: it carries the project's
 * id and is not a folder a host made.
 */
function elsewhere(db: Database, row: Placed, thorough: boolean): string | null {
  const offered = formerPaths(db, row.id).map((one) => one.path)
  if (thorough) {
    const parent = dirname(row.path)
    try {
      for (const name of readdirSync(parent).sort()) {
        if (!name.startsWith('.')) offered.push(join(parent, name))
      }
    } catch {
      /* The parent is gone too. */
    }
  }
  for (const path of offered) {
    if (path === row.path) continue
    const to = followable(db, row, path)
    if (to !== null) return to
  }
  return null
}

/** A path as the filesystem resolves it, or null when there is nothing there. */
function realOf(path: string): string | null {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

/** The page has said to the person that this project was followed; it is not said again. */
export function followedSaid(db: Database, id: number): boolean {
  return db.query('update projects set followed_from = null where id = ? and followed_from is not null').run(id).changes > 0
}
