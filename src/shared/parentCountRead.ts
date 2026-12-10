import { ORCHESTRATOR_SETTINGS } from 'kehikot-module-protocol'

import { PARENT_WORDS, type ParentCount } from './orchestrator.ts'

/**
 * What the person typed into one of the limits of spaces that run their sub-spaces (Settings › Project), read
 * without guessing (#741). A number past the bounds is refused in words that name the bounds: it is not clamped
 * to the nearest bound and saved, because the field then showed what was typed while the queue checked the bound.
 * What is no number at all puts the field back with nothing said, as before. Pure.
 */
export type ParentCountRead = { ok: true; value: number } | { ok: false; why: string | null }

export function parentCountRead(which: ParentCount, text: string): ParentCountRead {
  if (text.trim() === '') return { ok: false, why: null }
  const typed = Number(text)
  if (!Number.isFinite(typed)) return { ok: false, why: null }
  const value = Math.round(typed)
  const { min, max } = ORCHESTRATOR_SETTINGS[which]
  const label = PARENT_WORDS[which].label
  if (value > max) return { ok: false, why: `${label}: ${text.trim()} is more than ${max}, the most Kehikot allows. It is still what it was.` }
  if (value < min) return { ok: false, why: `${label}: ${text.trim()} is less than ${min}, the least Kehikot allows. It is still what it was.` }
  return { ok: true, value }
}
