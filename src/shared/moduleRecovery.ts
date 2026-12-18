/**
 * A module that keeps failing to come back by itself, as the person's Inbox says it: ONE item of the
 * host's own per module (`server/modules/recoveryInbox.ts`), from its `RECOVERY_INBOX_AFTER`th failed
 * try in a row (`server/modules/lifecycle.ts`) until it answers, a person stops it or it is unregistered.
 * The host keeps trying meanwhile; the item says why it fails and when the next try is, and offers
 * what a person can do that the host does not do by itself.
 */

/** The host's own list these are said in (`HOST_LISTS`). */
export const RECOVERY_MODULE = 'kehikko.recovery'
export const RECOVERY_BY = 'Kehikot'
/** The choices, exactly. Never a bare Start: the host is already starting it again. */
export const RECOVERY_CHOICES = { now: 'Try now', log: 'Open the log' } as const

const ID = /^down:([A-Za-z0-9._@-]{1,200})$/
/** The item's id for a module. */
export const downId = (module: string): string => `down:${module}`
/** The module an item of the list stands for, or null. */
export function downModuleOf(id: string): string | null {
  return ID.exec(id)?.[1] ?? null
}
