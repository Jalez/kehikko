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
  const text = byText ? textKey(data) : null
  const again = text !== null ? byText!.kept.get(text) : undefined
  if (again) return again
  const said = shaped(method, data)
  if (text !== null) {
    byText!.kept.set(text, said)
    if (byText!.kept.size > byText!.most) byText!.kept.delete(byText!.kept.keys().next().value!)
  }
  if (view) SHAPED.set(view, (SHAPED.get(view) ?? new Map<string, Shaped>()).set(method, said))
  return said
}

/** Each view's shaped answer, by method: kept as long as the view is. */
const SHAPED = new WeakMap<object, Map<string, Shaped>>()
/**
 * An answer's text, as a key: its length and a 64-bit digest of it, so a reading of a megabyte is not kept twice
 * to be compared. Two answers with one key are taken as one answer; with a 64-bit digest and the length, that is
 * not a case that happens.
 */
const textKey = (data: unknown): string => {
  const text = JSON.stringify(data) ?? ''
  return `${text.length}:${Bun.hash(text).toString(36)}`
}

/**
 * The methods whose shaped answers are kept by their text, and how many of each: as many as there are askers
 * asking about different places at once. Asked again and again with the same answer (measured on a person's
 * workload with twenty sessions: `steps.status` ~32 a minute from one module's page per space shown,
 * `spaces.runs` ~14, `tracker.get` ~14), where the schema's walk is 18–53 times the cost of the text.
 */
const BY_TEXT = new Map<string, { most: number; kept: Map<string, Shaped> }>([
  ['spaces.states', { most: 4, kept: new Map() }],
  ['spaces.links', { most: 4, kept: new Map() }],
  ['steps.status', { most: 16, kept: new Map() }],
  ['spaces.runs', { most: 8, kept: new Map() }],
  ['tracker.get', { most: 4, kept: new Map() }],
])
