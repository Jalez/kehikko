import { shaped } from '../../src/shared/shape.ts'
import { isView } from '../base/treeReading.ts'

type Shaped = ReturnType<typeof shaped>

/**
 * An answer held to the shape the protocol names for its method (`shaped`), once per answer rather than once per ask
 * (big-projects). A view the host keeps per version of a project (`spaceStore.derive` — the spaces' tree, an epic's
 * steps) is handed to every asker of that version, and holding it to the schema walked all of it again on every ask:
 * most of a `spaces.tree` on a project of a thousand spaces. Such a view is never changed after it is made (`isView`),
 * so its shaped answer stands for as long as it does.
 *
 * An answer worked out afresh on every ask whose content seldom changes (`BY_TEXT`: the spaces' states, a thousand
 * rows) is kept by its text, which is a fraction of the schema's walk: the same text is the same shaped answer, and a
 * different one is held to the shape again. Any other answer is shaped each time: it may be an object somebody changes.
 */
export function shapedOnce(method: string, data: unknown): Shaped {
  const view = isView(data) ? data : null
  const known = view ? SHAPED.get(view)?.get(method) : undefined
  if (known) return known
  const byText = view ? undefined : BY_TEXT.get(method)
  const text = byText ? JSON.stringify(data) : null
  const again = text !== null ? byText!.get(text) : undefined
  if (again) return again
  const said = shaped(method, data)
  if (text !== null) {
    byText!.set(text, said)
    if (byText!.size > 4) byText!.delete(byText!.keys().next().value!)
  }
  if (view) SHAPED.set(view, (SHAPED.get(view) ?? new Map<string, Shaped>()).set(method, said))
  return said
}

/** Each view's shaped answer, by method: kept as long as the view is. */
const SHAPED = new WeakMap<object, Map<string, Shaped>>()
/** The methods whose shaped answers are kept by their text, and the last few of each. */
const BY_TEXT = new Map<string, Map<string, Shaped>>([
  ['spaces.states', new Map()],
  ['spaces.links', new Map()],
])
