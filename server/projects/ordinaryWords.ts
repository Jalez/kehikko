import { readFile } from 'node:fs/promises'

/** The dictionary macOS ships. Where there is none, no word is ordinary and a capital makes a name distinctive: stricter, never looser. */
const DICTIONARY = '/usr/share/dict/words'

/** Which of these words the dictionary has, in lower case. Read when asked and not kept: the words asked about are names. */
export async function ordinaryWords(words: readonly string[], file = DICTIONARY): Promise<Set<string>> {
  const asked = new Set(words.map((word) => word.toLowerCase()))
  if (!asked.size) return new Set()
  const all = await readFile(file, 'utf8').catch(() => '')
  return new Set(all.split('\n').map((word) => word.toLowerCase()).filter((word) => asked.has(word)))
}
