import { PLACE_FACTS_PARAM, recordedPlaceResult } from 'kehikot-module-protocol'

import { PLACE_PARAM, RECORDED_PLACE_PATH } from '../messages/doorPlaces.ts'

/**
 * Whether a conversation is at work now, asked of the module that runs it (`facts` beside the recorded
 * place, protocol 2.114.0) at its registered address, by its place token: a turn of it runs, or its
 * process does and the module says no more. Never stored. A module that does not answer, or does not say,
 * is `unknown`, never `no`.
 */
export type AtWork = 'yes' | 'no' | 'unknown'

/** A look is made while somebody waits for an answer. */
export const AT_WORK_MS = 1500
const ANSWER_MAX = 8 * 1024 * 1024

export async function atWork(
  deps: { originOf(module: string): Promise<string | null>; fetch?: typeof fetch },
  one: { module: string; token: string; project: string },
  ms = AT_WORK_MS,
): Promise<AtWork> {
  try {
    const origin = await deps.originOf(one.module)
    /* Uninstalled: nothing here runs it. */
    if (!origin) return 'no'
    const url = `${origin}${RECORDED_PLACE_PATH}?${PLACE_PARAM}=${encodeURIComponent(one.token)}&project=${encodeURIComponent(one.project)}&${PLACE_FACTS_PARAM}=1`
    const response = await (deps.fetch ?? fetch)(url, { signal: AbortSignal.timeout(ms) })
    const text = response.ok ? await response.text() : ''
    const read = text && text.length <= ANSWER_MAX ? recordedPlaceResult.safeParse(JSON.parse(text)) : null
    if (!read?.success) return 'unknown'
    if (read.data.place === null) return 'no'
    const facts = read.data.place.facts
    if (facts?.running === false || facts?.working === false) return 'no'
    return facts?.running === true || facts?.working === true ? 'yes' : 'unknown'
  } catch {
    return 'unknown'
  }
}
