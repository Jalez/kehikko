/**
 * A project's spaces moved (a link or a parent, the tree, a turn of the Inbox, the steps' turns): its own news
 * (`CONTENT_SPACES`), and every project's machine-wide news of runs (`CONTENT_SPACES_EVERYWHERE`, protocol 2.168.0) when its runs moved.
 */
export interface SpacesMovedDeps {
  /** The project's own news of its spaces. */
  spaces(root: string): void
  /** Every project's news of runs, moved in one project's content. */
  everywhere(root: string): void
  /** Every project this host holds and finds on disk, by folder. */
  projects(): readonly string[]
  /** What `spaces.runs` answers for one project now (`SpaceRuns.read`). */
  runs(root: string): unknown
}

/**
 * The machine-wide news moves only when what `spaces.runs` answers for the project that moved is not what it answered
 * when it was last told (`ParentsNews`'s rule, one print per project, in memory). An Inbox turn or a tree edit fires many
 * times a minute while agents work and moves no run; each was a read by every reader of every project's runs. The
 * first move of a project is told: nothing is known of its runs yet. A read that fails is told too.
 */
export function spacesMovedBy(deps: SpacesMovedDeps): (root: string) => void {
  const told = new Map<string, string>()
  const runsMoved = (root: string): boolean => {
    let now: string
    try {
      now = JSON.stringify(deps.runs(root)) ?? 'null'
    } catch {
      told.delete(root)
      return true
    }
    if (told.get(root) === now) return false
    told.set(root, now)
    return true
  }
  return (root) => {
    deps.spaces(root)
    if (!runsMoved(root)) return
    for (const one of deps.projects()) deps.everywhere(one)
  }
}
