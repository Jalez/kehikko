/*
 * The bar's place controls as a drive finds them (`src/canvas/PlaceCrumbs.tsx`, `src/canvas/PlaceNav.tsx`):
 * one spelling for every drive, so a change to the bar is a change here.
 *
 *   - the open project's name is the breadcrumbs' `data-project`;
 *   - the projects menu is the project's chevron, or the last part where the project is the last part (the root);
 *   - where you are is the last part, its name in `[data-crumb-name]`;
 *   - the list of every space opens from the last part's menu, "All spaces…".
 */

export const CRUMBS = 'nav[data-place-crumbs]'
export const PROJECT_MENU = '[data-crumb-beside=""], [data-crumb-current=""]'
export const HERE = '[data-crumb-current]'
export const BACK = '[data-place-back]'
export const FORWARD = '[data-place-forward]'
export const RELOAD_KEHIKKO = '[data-place-reload]'

/** The open project's name. */
export const projectName = (page) => page.locator(CRUMBS).getAttribute('data-project').then((name) => name ?? '')

/** The name of where the page stands: a space, or the project at its root. */
export const hereName = (page) => page.locator(`${HERE} [data-crumb-name]`).innerText()

/** Until the open project's name includes `want`. */
export const untilProject = (page, want, timeout = 15000) =>
  page.waitForFunction(([crumbs, name]) => document.querySelector(crumbs)?.getAttribute('data-project')?.includes(name), [CRUMBS, want], { timeout })

/** Until where the page stands is called something including `want`. */
export const untilHere = (page, want, timeout = 15000) =>
  page.waitForFunction(([here, name]) => document.querySelector(`${here} [data-crumb-name]`)?.textContent?.includes(name), [HERE, want], { timeout })

/** Opens the list of every space (the old picker's list), from the last part's menu. */
export async function openAllSpaces(page, timeout = 15000) {
  await page.locator(HERE).click({ timeout })
  await page.locator('[data-crumb-all]').click({ timeout })
  await page.waitForSelector('[data-space-picker]', { timeout })
}

/** Opens the projects menu. */
export const openProjects = (page, timeout = 15000) => page.locator(PROJECT_MENU).first().click({ timeout })
