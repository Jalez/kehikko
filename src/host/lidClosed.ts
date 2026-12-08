import { z } from 'zod'

/**
 * "Keep working with the lid closed", as this page sees it (Settings › This computer).
 *
 * The desktop shell owns the setting (kehikko-desktop `src-tauri/src/lid.rs`): it is the process
 * that owns the app's lifetime, so it is the one that can put the Mac back to sleeping on quit, on a
 * crash (checked on the next start) and on battery. It keeps the setting and its undo record in the
 * machine directory, and reads the machine's real state from `pmset -g` every time. This page holds
 * nothing: it shows what the shell answers and sends the person's presses.
 *
 * Two commands, through `window.__TAURI_INTERNALS__.invoke` (the door `theme.ts`, `appUpdate.ts`
 * and `shellCapture.ts` use), granted to the host's own origins only:
 *
 *  - `lid_status` → the status below.
 *  - `set_lid({ wanted?, onlyOnPower? })` → the status after the press. Neither argument is "Try
 *    again". A change to the machine goes through macOS's own administrator prompt; the shell
 *    answers at once with `state: 'asking'` while it is up, and this page reads again.
 *
 * No shell (a browser tab), or a shell without the commands, is `null`: the page says the setting
 * is the Kehikot app's for macOS.
 */

export const lidStatusSchema = z.object({
  version: z.number(),
  state: z.enum(['unavailable', 'asking', 'off', 'on', 'battery', 'needs-you', 'stuck', 'elsewhere']),
  wanted: z.boolean(),
  onlyOnPower: z.boolean(),
  /** `SleepDisabled`, as `pmset -g` says it now; null when it could not be read. */
  sleepDisabled: z.boolean().nullable(),
  setByKehikot: z.boolean(),
  onPower: z.boolean().nullable(),
  busy: z.boolean(),
  error: z.string().nullable(),
})

export type LidStatus = z.infer<typeof lidStatusSchema>
export type LidState = LidStatus['state']

/** A status the shell sent, or null for anything that is not one. */
export function readLidStatus(value: unknown): LidStatus | null {
  const parsed = lidStatusSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

export interface LidDoor {
  status(): Promise<LidStatus | null>
  set(change: { wanted?: boolean; onlyOnPower?: boolean }): Promise<LidStatus | null>
}

type Internals = { invoke?: (cmd: string, payload?: unknown) => Promise<unknown> }

/** The shell's door, when this page runs inside the desktop app; null otherwise. */
export function lidDoor(): LidDoor | null {
  const internals = (globalThis as { __TAURI_INTERNALS__?: Internals }).__TAURI_INTERNALS__
  if (!internals || typeof internals.invoke !== 'function') return null
  const call = async (cmd: string, payload?: unknown): Promise<LidStatus | null> => {
    try {
      return readLidStatus(await internals.invoke!(cmd, payload))
    } catch {
      /* An older app without the commands, or a refused origin. */
      return null
    }
  }
  return {
    status: () => call('lid_status'),
    set: (change) => call('set_lid', change),
  }
}

/** How soon to read again: quickly while macOS's prompt is up, else to follow the power source. */
export function readAgainIn(status: LidStatus | null): number | null {
  if (!status) return null
  return status.state === 'asking' ? 1000 : 5000
}

export const LID_WORDS = {
  label: 'Keep working with the lid closed',
  description: 'Kehikot and the agents it runs keep working when you close the lid. Off unless you turn it on.',
  onlyOnPower: 'Only on power',
  onlyOnPowerAbout: 'On battery, Kehikot lets the Mac sleep again, and turns this back on when power returns.',
  explain:
    'With this on, the Mac stays awake with its lid shut: it runs warm, and on battery it keeps using the battery. Turning it on, and back off, asks macOS for an administrator’s OK in macOS’s own window. Kehikot never sees the password. When Kehikot quits, it lets the Mac sleep again.',
  ask: 'Ask macOS',
  cancel: 'Cancel',
  retry: 'Try again',
  noShell: 'Only the Kehikot app for macOS can keep the Mac awake with the lid closed.',
  oldShell: 'This version of the Kehikot app cannot keep the Mac awake with the lid closed. Update the app to use it.',
} as const

/** What the setting says now, in one sentence, and whether it offers "Try again". */
export function lidSays(status: LidStatus): { says: string; tone: 'ok' | 'quiet' | 'warn' | 'bad'; retry: boolean } {
  switch (status.state) {
    case 'unavailable':
      return { says: 'Kehikot could not read this Mac’s power settings, so it cannot keep it awake with the lid closed.', tone: 'quiet', retry: false }
    case 'asking':
      return { says: 'macOS is asking for an administrator’s OK.', tone: 'quiet', retry: false }
    case 'on':
      return {
        says: status.setByKehikot
          ? 'On: the Mac stays awake with the lid closed while Kehikot runs.'
          : 'On: the Mac is already set never to sleep, by something other than Kehikot.',
        tone: 'ok',
        retry: false,
      }
    case 'off':
      return { says: 'Off: the Mac sleeps when you close the lid.', tone: 'quiet', retry: false }
    case 'battery':
      return { says: 'On battery, so Kehikot let the Mac sleep again. It turns this back on when power returns.', tone: 'quiet', retry: false }
    case 'needs-you':
      return {
        says: status.error
          ? `Not on: macOS said “${status.error}”. Kehikot needs your OK to turn it on.`
          : 'Not on: Kehikot needs your OK in macOS’s window to turn it on.',
        tone: 'warn',
        retry: true,
      }
    case 'stuck':
      return {
        says: status.error
          ? `Your Mac is still set never to sleep. Kehikot could not set it back: macOS said “${status.error}”.`
          : 'Your Mac is still set never to sleep. Kehikot needs your OK in macOS’s window to set it back.',
        tone: 'bad',
        retry: true,
      }
    case 'elsewhere':
      return {
        says: 'The Mac is set never to sleep, by something other than Kehikot (pmset disablesleep). Kehikot leaves it as it is.',
        tone: 'warn',
        retry: false,
      }
  }
}
