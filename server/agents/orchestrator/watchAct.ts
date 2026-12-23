import { randomBytes } from 'node:crypto'
import { findSpace, strictlyBelowAny, watchRefusal, watchRemoveSchema, watchSchema, watchUntil, type OrchestratorWatch, type SpaceNode } from 'kehikot-module-protocol'

import { rootedOnce } from '../../../src/shared/orchestrator.ts'
import { PARENT_SAYS } from './parentSays.ts'
import type { ParentRow, ParentStore } from './store.ts'

interface WatchDeps {
  store: ParentStore
  tree: readonly SpaceNode[]
  about(one: OrchestratorWatch['about']): string
  changed(): void
}

/** `watch`: a space's conversation asks to be told once when one sub-space or step below it comes to something, or drops one of its own watches. */
export function watchBy(deps: WatchDeps, me: { row: ParentRow; space: string[]; name: string }, args: Record<string, unknown>): { text: string; failed: boolean } {
  const { store } = deps
  const { row } = me
  if (args.remove !== undefined) {
    const read = watchRemoveSchema.safeParse(args)
    if (!read.success) return { text: 'remove names one of your open watches by its id, and nothing else.', failed: true }
    return store.ownWatches(row).some((one) => one.id === read.data.remove) && store.endWatch(row.id, read.data.remove) ? { text: `Watch ${read.data.remove} was removed.`, failed: false } : { text: `No open watch ${read.data.remove} is yours.`, failed: true }
  }
  const read = watchSchema.safeParse(args)
  if (!read.success) {
    const issue = read.error.issues[0]
    return { text: `A watch names one space or step (about), one condition (when: done, unblocked, needs-someone, merged or report), and why in one line: ${issue?.path.join('.') || 'it'} — ${issue?.message ?? 'malformed'}. Nothing was watched.`, failed: true }
  }
  const ask = read.data
  if ('space' in ask.about) {
    const found = findSpace(deps.tree, { ids: ask.about.space })
    if (!found.ok) return { text: `${found.why} Nothing was watched.`, failed: true }
    if (!strictlyBelowAny(rootedOnce(deps.tree), me.space, ask.about.space)) return { text: `${PARENT_SAYS.notUnder(found.path.map((one) => one.name).join(' › '), me.name)} Nothing was watched.`, failed: true }
  } else if (!(me.space.length === 0 || (me.space.length === 1 && me.space[0] === ask.about.step.epic))) {
    return { text: `${PARENT_SAYS.notUnder(`step ${ask.about.step.id} of ${ask.about.step.epic}`, me.name)} Nothing was watched.`, failed: true }
  }
  const now = store.now()
  const open: OrchestratorWatch[] = store.ownWatches(row).map((one) => ({ id: one.id, about: one.about, when: one.when, until: one.until, fired: one.fired }))
  const refused = watchRefusal(open, ask, now)
  if (refused) return { text: refused, failed: true }
  const id = `w${randomBytes(6).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x')}`
  const until = watchUntil(ask, now)
  const about = deps.about(ask.about)
  const log = store.log(row.id, 'watch', `Watching ${about}: ${ask.when}`, { watch: id })
  store.watch(row.id, id, ask.about, ask.when, ask.why, until, log)
  deps.changed()
  return { text: `Watch ${id} is open until ${until}: ${about}, when ${ask.when}. It fires once, then ends. The person sees it in their Inbox and may take it back.`, failed: false }
}
