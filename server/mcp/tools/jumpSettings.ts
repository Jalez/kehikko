import { settingsJumpIn, SETTINGS_JUMPS } from '../../../src/shared/settingsJump.ts'
import { paceRefusal } from '../../../src/shared/jump.ts'
import { listCanvases } from '../../projects/canvases.ts'
import type { Door } from '../door.ts'

/**
 * `jump` with `settings: { page, field? }` (#700): the project's settings window opened on the page on screen, at one
 * page with one field lit — today Project › Sub-space runs, the limits on what spaces start in their sub-spaces. It
 * changes nothing: only the person edits the values, and closing the window is going back. Paced as every jump is.
 */

export const SETTINGS_JUMP_PROPERTY = {
  settings: {
    type: 'object',
    description:
      `Open the person’s project settings at one page, a field lit, for them to read or change — when they ask where a `
      + `limit is set. page: ${Object.keys(SETTINGS_JUMPS).map((one) => `"${one}"`).join(', ')} (Project › Sub-space runs: at work at once, starts an hour, how deep); `
      + 'field: atWork, startsAnHour or depth. Nothing is changed: only they edit the values. Not with the other targets.',
    properties: { page: { type: 'string' }, field: { type: 'string' } },
    required: ['page'],
  },
} as const

/** The jump into the settings, asked of the page on screen; its answer in words. */
export async function jumpToSettings(args: Record<string, unknown>, door: Door): Promise<{ text: string; failed: boolean }> {
  const asked = settingsJumpIn(args.settings)
  if (!asked.ok) return { text: `${asked.why} Nothing moved.`, failed: true }
  if (['project', 'kehikko', 'space', 'epic', 'parts', 'step', 'inbox'].some((key) => args[key] !== undefined && args[key] !== null)) {
    return { text: 'settings opens the person’s project settings, and the other targets go to a place: name one or the other. Nothing moved.', failed: true }
  }
  const which = door.which()
  if (!which.ok) return { text: `${which.why} jump opens the settings of the page on screen. Nothing moved.`, failed: true }
  const screen = listCanvases(door.db).find((c) => c.id === which.id)
  if (!screen || screen.project === null) return { text: 'The page on screen has no project open. Nothing moved.', failed: true }
  const jumps = door.jumps ?? new Map<number, number>()
  const now = door.now ? door.now() : Date.now()
  const tooSoon = paceRefusal(jumps.get(0), now)
  if (tooSoon) return { text: tooSoon, failed: true }
  if (!door.headers?.jump) return { text: 'This host does not jump the view. Nothing moved.', failed: true }
  const came = await door.headers.jump(screen.id, { settings: asked.settings })
  if (!came) return { text: 'The page on screen is not listening right now. If Kehikot is in front of the person, try again in a moment.', failed: true }
  if (came.held) return { text: came.why, failed: false }
  if (!came.ok) return { text: `Nothing moved: ${came.why}`, failed: true }
  jumps.set(0, now)
  ;(door.log ?? ((said: string) => console.info(said)))(`jump: an agent opened the project settings at ${asked.settings.target}`)
  return {
    text: `Opened the person’s project settings at ${asked.title}${asked.field ? `, the field ${asked.field} lit` : ''}. Nothing was changed: only they edit the values; tell them it is there. Closing the window is going back.`,
    failed: false,
  }
}
