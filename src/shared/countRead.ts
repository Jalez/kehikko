import { ORCHESTRATOR_SETTINGS } from 'kehikot-module-protocol'

import { PARENT_WORDS, type ParentCount } from './orchestrator.ts'
import { STARTS_MOST, STARTS_WORDS, type StartsCount } from './serviceCalls.ts'

/**
 * What the person typed into one of the limits on agents' work: the limits of spaces that run their sub-spaces
 * (Project settings › Spaces that run their sub-spaces) and of agents starting agents (Settings › Agents). Read without guessing (#741). A number
 * past the bounds is refused in words that name the bounds. It is not clamped to the nearest bound and saved, because
 * then the field showed what was typed while the queue checked the bound. What is no number at all puts the field
 * back with nothing said, as before. Pure.
 */
export type CountRead = { ok: true; value: number } | { ok: false; why: string | null }

export function countRead(label: string, bounds: { min: number; max: number }, text: string): CountRead {
  if (text.trim() === '') return { ok: false, why: null }
  const typed = Number(text)
  if (!Number.isFinite(typed)) return { ok: false, why: null }
  const value = Math.round(typed)
  if (value > bounds.max) return { ok: false, why: `${label}: ${text.trim()} is more than ${bounds.max}, the most Kehikot allows. It is still what it was.` }
  if (value < bounds.min) return { ok: false, why: `${label}: ${text.trim()} is less than ${bounds.min}, the least Kehikot allows. It is still what it was.` }
  return { ok: true, value }
}

export const parentCountRead = (which: ParentCount, text: string): CountRead => countRead(PARENT_WORDS[which].label, ORCHESTRATOR_SETTINGS[which], text)

export const startsCountRead = (which: StartsCount, text: string): CountRead => countRead(STARTS_WORDS.counts[which].label, STARTS_MOST[which], text)
