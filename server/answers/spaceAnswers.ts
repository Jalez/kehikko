import type { SpacesDescribeResult, SpacesLinksResult, SpacesRunsResult, SpacesSectionsResult, SpacesStatesResult, SpacesTreeResult } from 'kehikot-module-protocol'

/**
 * What the answers (`answers.ts`) are given of a project's spaces: the spaces' map (`spaces.tree`, `spaces.links`,
 * `spaces.states`, protocol 2.132.0; `spaceMap.ts`), read from the project's files and what the server holds live (null
 * for a folder it holds no project at), and the edits of a space's own record, each by the tree's one writer:
 * `spaces.sections` (2.158.0, `spaceSections.ts`) and `spaces.describe` (2.159.0, `spaceSummary.ts`).
 */
export interface SpaceAnswers {
  tree(root: string): SpacesTreeResult | null
  links(root: string): SpacesLinksResult | null
  states(root: string, space?: readonly string[]): Promise<SpacesStatesResult | null>
  sections?(root: string, params: unknown): SpacesSectionsResult
  describe?(root: string, params: unknown): SpacesDescribeResult
  /** `spaces.runs` (2.161.0, `orchestrator/spaceRuns.ts`): the runs spaces started under `space`, at work and waiting, and the limits. */
  runs?(root: string, space?: readonly string[]): SpacesRunsResult | null
  /** Protocol 2.168.0, `spaces.runs { everywhere: true }`: every project's runs at once; `root` the open project, or null. */
  runsEverywhere?(root: string | null): SpacesRunsResult
}

/** Said for an edit of a space's own record when there is no project, or no tree to edit: nothing changed. */
export const NO_TREE_SAID = 'This call stands in no project, or this host was not given its tree of spaces to edit. Nothing was changed.'

/**
 * `spaces.runs`: one project's under a space, or (protocol 2.168.0, `everywhere`) every project's at once, whichever if
 * any the call stands in. Null when neither can be answered (no project and no machine-wide read).
 */
export function readRuns(spaces: SpaceAnswers | undefined | null, root: string | null, params: unknown): SpacesRunsResult | null {
  const asked = params as { space?: string[]; everywhere?: true }
  if (asked.everywhere && spaces?.runsEverywhere) return spaces.runsEverywhere(root)
  return root && spaces?.runs ? spaces.runs(root, asked.space) : null
}
