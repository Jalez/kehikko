/**
 * Where a text names one of the person's projects, by whole words.
 *
 * A DISTINCTIVE name (a capital, a digit, a dash, an underscore or another mark in it) is found
 * anywhere. A PLAIN one ("notes") is a word people write, so it is found only where a text spells a
 * name: in a path, in backticks, or as a table's cell (what is in brackets aside: `lantern (npm)`). The answer is always a line number, never the
 * word: a refusal that repeated the name would be one more place it is written.
 *
 * Two edges, both measured on this project's own pull requests and pushes:
 *
 *  - "Editor" is a word with a capital, not a distinctive name: in a repository that has an editor,
 *    every other push was refused. A lone capitalised word that the computer's dictionary has is
 *    plain, its capital part of it.
 *  - A path that starts inside the repository (`tests/a.ts`) names no project: a folder of that name is in
 *    half of all repositories, and pushed code cannot be reworded. A path counts where it starts outside:
 *    at the root, at home, with `..`, or at an address. `owner/notes` is looked for as itself.
 */

export interface Wanted {
  /** The name as its folder, Kehikot or its remote spells it. */
  name: string
  /** An ordinary word, capitals aside, as the dictionary has it (`ordinaryWords.ts`). */
  ordinary?: boolean
}

/** What may stand inside a name, so a name beside it is part of a longer one: `acme` is not in `acme-tools`. */
const INSIDE = String.raw`[\p{L}\p{N}_-]`

const quoted = (name: string) => name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

/** Only letters, the first alone a capital: "Harbour". */
export const capitalised = (name: string): boolean => /^\p{Lu}\p{Ll}+$/u.test(name)

/** A name no sentence holds by accident. */
export const distinctive = ({ name, ordinary = false }: Wanted): boolean => /[^\p{Ll}]/u.test(name) && !(ordinary && capitalised(name))

/** Where a path starts outside the repository it is written in: the root, home, a drive, a step up, an address. */
const OUTSIDE = /^(?:[~$/\\]|\.\.[\\/]|[A-Za-z]:[\\/]|[a-z][a-z+.-]*:\/\/|(?:[\w.-]+@)?[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?::\d+)?[:\\/])/

/** The places of a line where a plain word is a name: parts of a path, what is in backticks, a table's cells. */
export function spelledIn(line: string): string[] {
  const parts: string[] = []
  for (const token of line.split(/[\s`'"()<>[\]{}|,;=]+/)) {
    if (!/[\\/]/.test(token) || !OUTSIDE.test(token)) continue
    parts.push(...token.split(/[\\/:]+/).map((part) => part.replace(/(?:\.git)?[.!?]*$/, '')))
  }
  for (const [, code] of line.matchAll(/`+([^`]+)`+/g)) parts.push(code!.trim())
  if (line.trimStart().startsWith('|')) parts.push(...line.split('|').map((cell) => cell.replace(/[*`~]|\([^()]*\)/g, '').trim()))
  return parts.filter(Boolean)
}

/** Whether a line names this one. `parts` is `spelledIn(line)`, read once for every name. */
export function finder(wanted: Wanted): (line: string, parts: readonly string[]) => boolean {
  const { name } = wanted
  const plain = name.toLowerCase()
  if (!distinctive(wanted)) {
    const same = wanted.ordinary && capitalised(name) ? (part: string) => part === name : (part: string) => part.toLowerCase() === plain
    return (_line, parts) => parts.some(same)
  }
  /* Where only capitals set it apart they are part of what is looked for; else a case is no disguise. */
  const word = new RegExp(`(?<!${INSIDE})${quoted(name)}(?!${INSIDE})`, /^\p{L}+$/u.test(name) ? 'u' : 'iu')
  return (line, parts) => word.test(line) || parts.some((part) => part.toLowerCase() === plain)
}
