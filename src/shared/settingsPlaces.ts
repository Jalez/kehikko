/**
 * Where a place in the settings windows is, in words, for messages read by somebody who cannot see the
 * page — an agent (#700). Imports nothing, so the messages that name a place (`serviceCalls.ts`,
 * `checkoutCare.ts`) and the windows' titles (`settingsTitle` in `agentSettings.ts`) all read it.
 */

/** A project's settings window's title, before the project's name. */
export const PROJECT_SETTINGS_TITLE = 'Project settings'

/** The project window's page of tracker sources, how they are read and the tracker news switch (`TrackerSettings.tsx`). */
export const PROJECT_TRACKERS_PAGE = 'Trackers'

/**
 * Where a heading of a project's settings window is: the window by its title, then how it is opened,
 * in the words of the header (`Projects.tsx`, `PlaceCrumbs.tsx`).
 */
export function projectSettingsAt(heading: string): string {
  return `${PROJECT_SETTINGS_TITLE} › ${heading}, from the gear on the project’s row in the projects menu`
}

/** Where a project's tracker sources, their reading and the tracker news switch are, for a message. */
export const PROJECT_TRACKERS_AT = projectSettingsAt(PROJECT_TRACKERS_PAGE)
