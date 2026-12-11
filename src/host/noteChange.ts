import { plainText, type Inline } from '../shared/markdown.ts'

/**
 * One change of a release's notes, as the release-note format writes it
 * (Jalez/kehikko-protocol, docs/release-notes.md): a bullet that opens with a
 * bold headline of a few words, then the detail, which is optional. What's new
 * shows the headline and folds the detail; the Updates menu shows the headline
 * alone. A bullet from before the format, with no bold lead, is all detail and
 * is shown as it is. Pure: the nodes are the safe tree `shared/markdown.ts`
 * makes, and they stay nodes.
 */
export interface NoteChange {
  headline: Inline[] | null
  detail: Inline[]
}

/** The punctuation between a headline and its detail, dropped from the detail's start. */
const JOINER = /^[\s—–:-]+/

export function noteChange(item: readonly Inline[]): NoteChange {
  const at = item.findIndex((one) => !(one.kind === 'text' && !one.text.trim()))
  const first = item[at]
  if (first?.kind !== 'strong' || !plainText(first.children).trim()) return { headline: null, detail: [...item] }
  const rest = item.slice(at + 1)
  const lead = rest[0]
  const detail = lead?.kind === 'text' ? [{ kind: 'text' as const, text: lead.text.replace(JOINER, '') }, ...rest.slice(1)] : rest
  return { headline: first.children, detail: plainText(detail).trim() ? detail : [] }
}

/** Whether a handle (`@login`) is mentioned in these nodes: a folded detail that names the person opens. */
export function mentions(nodes: readonly Inline[], login: string | null): boolean {
  if (!login) return false
  return plainText(nodes).toLowerCase().includes(`@${login.toLowerCase()}`)
}
