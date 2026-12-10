import { nodeOf, spaceAt, spaceSaid, type SessionFacts, type SpaceNode } from 'kehikot-module-protocol'
import type { SpaceHoldings } from 'kehikot-module-protocol/serve'

import { rootedOnce } from '../../../src/shared/orchestrator.ts'
import { spaceStore } from '../../base/spaceStore.ts'
import type { Here } from '../../messages/doorPlaces.ts'
import type { Project } from '../../projects/projects.ts'
import { spaceTree } from '../../projects/spaces.ts'
import { spaceOfHere } from './orchestration.ts'

/**
 * The steer of sub-space-driven work (Jalez/kehikko#579): when a conversation's turn changed files or worked on tracker
 * items that one of its space's sub-spaces holds, it is told so in words — once per sub-space per turn, and only for
 * what it was not told already — with the way to hand that work out. Never blocking: a message to read, nothing stopped.
 *
 * The same at Root (`[]`) and at every depth. "Holds" is the protocol's: what each module publishes for a space
 * (`readSpaceHoldings` over the space's subtree, read once) and the space's tracker refs (`refsOf`, `unionOf` over its
 * subtree, handed in). A holding deeper down belongs to the direct sub-space above it. No second walk, no list of its own.
 */

/** What a conversation's turn touched that one direct sub-space holds. */
export interface Touched {
  child: string[]
  files: string[]
  refs: string[]
}

const under = (file: string, held: string): boolean => {
  const a = file.replace(/^\.\//, '')
  const b = held.replace(/^\.\//, '').replace(/\/+$/, '')
  return a === b || a.startsWith(`${b}/`)
}

/**
 * Which direct sub-spaces of `space` hold what a turn touched: the files it changed (project-relative, as its module
 * says them in `facts.work[].changed`) and the refs it worked on (`facts.refs`). `held` is `readSpaceHoldings` from
 * `space`; `refsOfChild` a sub-space's tracker refs over its subtree. In tree order; none when nothing matched.
 */
export function touchedChildren(
  tree: readonly SpaceNode[],
  space: readonly string[],
  held: readonly SpaceHoldings[],
  refsOfChild: (ids: readonly string[]) => readonly string[],
  facts: Pick<SessionFacts, 'work' | 'refs'> | null,
): Touched[] {
  const node = nodeOf(rootedOnce(tree), [...space])
  if (!node || !node.children.length || !facts) return []
  const files = [...new Set((facts.work ?? []).flatMap((one) => one.changed ?? []))]
  const refs = [...new Set(facts.refs ?? [])]
  if (!files.length && !refs.length) return []
  const out: Touched[] = []
  for (const child of node.children) {
    const ids = [...space, child.id]
    const mine = held.filter((one) => one.ids.length > space.length && one.ids[space.length] === child.id)
    const documents = mine.flatMap((one) => one.holdings.documents ?? [])
    const childRefs = new Set([...mine.flatMap((one) => one.holdings.refs ?? []), ...refsOfChild(ids)])
    const hitFiles = files.filter((file) => documents.some((doc) => under(file, doc)))
    const hitRefs = refs.filter((ref) => childRefs.has(ref))
    if (hitFiles.length || hitRefs.length) out.push({ child: ids, files: hitFiles, refs: hitRefs })
  }
  return out
}

const MOST = 5
const listed = (items: readonly string[]): string => (items.length > MOST ? `${items.slice(0, MOST).join(', ')} and ${items.length - MOST} more` : items.join(', '))

/** The words a conversation is told: what each sub-space holds of its turn, and where that work goes. */
export function steerWords(tree: readonly SpaceNode[], touched: readonly Touched[]): string {
  const each = touched.map((one) => {
    const at = spaceAt(tree, one.child)
    const name = `${at ? spaceSaid(at) : one.child.join(' › ')} (${one.child.join('/')})`
    return `${name} holds ${listed([...one.files, ...one.refs])}`
  })
  return (
    `This turn touched what ${touched.length === 1 ? 'a sub-space holds' : 'sub-spaces hold'}: ${each.join('; ')}. `
    + `Sub-space-driven work: that belongs to ${touched.map((one) => one.child.join('/')).join(', ')}; hand it out with start_in_space `
    + '(or send_message to its live conversation) with a brief for just that task, rather than doing it here. A small fix can stay here. Nothing was stopped.'
  )
}

export interface SteerDeps {
  projectById(id: number): Project | null
  /** The conversation's place and live facts (`conversationAsker`); null when it cannot be found. */
  find(project: Project, module: string, session: string): Promise<{ here: Here; facts: SessionFacts | null } | null>
  say(project: number, to: { module: string; session: string }, body: string): void
  /** A space's tracker refs over its subtree (`refsOf` in `server/trackers/spaceRefs.ts`, `unionOf`). */
  refsOf(root: string, ids: readonly string[], tree: readonly SpaceNode[]): readonly string[] | null
  /** Injected by tests. */
  tree?(root: string): SpaceNode[]
  holdings?(root: string, from: readonly string[]): SpaceHoldings[]
}

/** The steer, held per conversation: what it was told of each sub-space, so a turn says only what is new. */
export class Steer {
  readonly #told = new Map<string, Set<string>>()

  constructor(private readonly deps: SteerDeps) {}

  /** A conversation's turn ended: tell it, once, what of its turn its sub-spaces hold. Never throws. */
  async turnEnded(projectId: number, module: string, session: string): Promise<string | null> {
    try {
      const project = this.deps.projectById(projectId)
      if (!project || project.missing) return null
      const found = await this.deps.find(project, module, session)
      if (!found) return null
      const space = spaceOfHere(found.here)
      const tree = (this.deps.tree ?? spaceTree)(project.path)
      /* From the store of the tree (`holdingsUnder`), not a walk of the subtree on the disk (#611). */
      const held = (this.deps.holdings ?? ((root, from) => spaceStore.holdingsUnder(root, from)))(project.path, space)
      const touched = touchedChildren(tree, space, held, (ids) => this.deps.refsOf(project.path, ids, tree) ?? [], found.facts)
      const key = `${projectId}\n${module}\n${session}`
      const told = this.#told.get(key) ?? new Set<string>()
      const fresh = touched
        .map((one) => {
          const item = (what: string) => `${one.child.join('/')}\n${what}`
          return { ...one, files: one.files.filter((f) => !told.has(item(f))), refs: one.refs.filter((r) => !told.has(item(r))) }
        })
        .filter((one) => one.files.length || one.refs.length)
      if (!fresh.length) return null
      for (const one of fresh) for (const what of [...one.files, ...one.refs]) told.add(`${one.child.join('/')}\n${what}`)
      this.#told.set(key, told)
      const body = steerWords(tree, fresh)
      this.deps.say(projectId, { module, session }, body)
      return body
    } catch {
      return null
    }
  }
}
