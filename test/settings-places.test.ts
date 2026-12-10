import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'

import { CARE_HEADING } from '../src/shared/checkoutCare.ts'
import { PARENT_WORDS } from '../src/shared/orchestrator.ts'
import { PROJECT_TRACKERS_AT, PROJECT_TRACKERS_PAGE, projectSettingsAt } from '../src/shared/settingsPlaces.ts'
import { MODE_REFUSED, NO_SOURCE_SAID } from '../src/shared/trackerSources.ts'

/**
 * #700: Kehikot's words named "Settings › Project › …", a path that does not exist, and an agent passed it on as fact.
 * Every place a message names is said with `projectSettingsAt`, from the same constants the window draws its page
 * titles and headings with; no "Settings › Project / Trackers / Worktrees" is left in the code, its comments, the
 * README or CLAUDE.md.
 */

const ROOT = join(import.meta.dir, '..')
const files = (dir: string): string[] =>
  readdirSync(join(ROOT, dir)).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(join(ROOT, path)).isDirectory()) return files(path)
    return /\.(ts|tsx)$/.test(name) ? [path] : []
  })
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

describe('where a setting is, said to someone who cannot see the page', () => {
  test('no path that does not exist is left', () => {
    const wrong = /(?<!Project |App )Settings › (Project|Trackers|Worktrees)/
    const found = [...files('server'), ...files('src'), 'docs/README.md', 'CLAUDE.md'].filter((path) => wrong.test(read(path)))
    expect(found).toEqual([])
  })

  test('each heading a message names is one the project window draws', () => {
    const project = read('src/canvas/SettingsProject.tsx')
    expect(project).toContain('{W.heading}')
    expect(project).toContain('{CARE_HEADING}')
    expect(read('src/canvas/Settings.tsx')).toContain('trackers: { title: PROJECT_TRACKERS_PAGE')
    expect(projectSettingsAt(PARENT_WORDS.heading)).toContain(`Project settings › ${PARENT_WORDS.heading}`)
    expect(projectSettingsAt(CARE_HEADING)).toContain(`Project settings › ${CARE_HEADING}`)
    expect(PROJECT_TRACKERS_AT).toBe(projectSettingsAt(PROJECT_TRACKERS_PAGE))
  })

  test('the tracker messages agents read name the project window’s Trackers page', () => {
    expect(MODE_REFUSED.off).toContain(PROJECT_TRACKERS_AT)
    expect(NO_SOURCE_SAID).toContain(PROJECT_TRACKERS_AT)
  })
})
