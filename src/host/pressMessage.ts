import { MESSAGE, PROTOCOL } from 'kehikot-module-protocol'
import type { Pressing } from '@/shared/header.ts'

export type { Pressing }

/** Keep the ordinary press wire shape unchanged, including footer-only text. */
export function pressMessage(id: string, press: Pressing) {
  const { item, value, optionAction, token, pass, text, place, carried } = press
  const base = { protocol: PROTOCOL, id, item }
  if (optionAction) {
    return { ...base, type: MESSAGE.OPTION_PRESS, value, optionAction, token, pass, ...(text !== undefined ? { text } : {}) }
  }
  return {
    ...base, type: MESSAGE.PRESS,
    ...(value === undefined ? {} : { value }),
    ...(place ? { place } : {}),
    ...(carried ? { carried } : {}),
    ...(place && text !== undefined ? { text } : {}),
    ...(pass ? { pass } : {}),
  }
}
