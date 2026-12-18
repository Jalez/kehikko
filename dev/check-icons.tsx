/**
 * `bun dev/check-icons.tsx` (a step of `bun run verify`): every icon name the protocol lets a module count on is one this
 * host draws.
 *
 * - The header's vocabulary (`HEADER_ICONS` in the package, 1.6.0) is a key of the host's `HEADER_ICONS`
 *   (`src/canvas/HeaderIcons.tsx`) and draws as itself. The host's table is a `Map` of strings, so the typecheck
 *   cannot see a name the protocol added that the host does not draw: the module's button would show its label's first
 *   letters, and nothing would say so.
 * - Every module icon key (`MODULE_ICONS`, protocol 2.14.0) draws as itself, never the fallback initial: each Lucide name
 *   has its component (`LUCIDE_DRAWN`) and each brand its path (`BRAND_MARKS`), and nothing else does.
 *
 * Replaces, from the unit tests deleted in Jalez/kehikko#1092: `header-menus.test.tsx` ("every name in the protocol
 * vocabulary is known to the host") and `module-icons.test.tsx` ("every key the protocol names can be drawn").
 */
import { BRAND_MODULE_ICONS, HEADER_ICONS as PROTOCOL_HEADER_ICONS, LUCIDE_MODULE_ICONS, MODULE_ICONS } from 'kehikot-module-protocol'
import { renderToStaticMarkup } from 'react-dom/server'

import { BRAND_MARKS } from '../src/canvas/brandMarks.ts'
import { HEADER_ICONS, ItemIcon } from '../src/canvas/HeaderIcons.tsx'
import { LUCIDE_DRAWN, ModuleIcon } from '../src/canvas/ModuleIcon.tsx'
import { report } from './ratchet.ts'

const said: string[] = []

for (const name of PROTOCOL_HEADER_ICONS) {
  if (!HEADER_ICONS.has(name)) said.push(`The protocol's header icon "${name}" is not in HEADER_ICONS (src/canvas/HeaderIcons.tsx): a module's item with it is drawn as its first letters.`)
  else if (!renderToStaticMarkup(<ItemIcon name={name} />).includes(`data-icon="${name}"`)) said.push(`The header icon "${name}" does not draw.`)
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join('\n') === [...b].sort().join('\n')
const without = (a: readonly string[], b: readonly string[]) => a.filter((one) => !b.includes(one))
if (!sameSet(Object.keys(LUCIDE_DRAWN), LUCIDE_MODULE_ICONS)) {
  said.push(`LUCIDE_DRAWN (src/canvas/ModuleIcon.tsx) and the protocol's LUCIDE_MODULE_ICONS differ: missing ${without(LUCIDE_MODULE_ICONS, Object.keys(LUCIDE_DRAWN)).join(', ') || 'none'}, extra ${without(Object.keys(LUCIDE_DRAWN), LUCIDE_MODULE_ICONS).join(', ') || 'none'}.`)
}
if (!sameSet(Object.keys(BRAND_MARKS), BRAND_MODULE_ICONS)) {
  said.push(`BRAND_MARKS (src/canvas/brandMarks.ts) and the protocol's BRAND_MODULE_ICONS differ: missing ${without(BRAND_MODULE_ICONS, Object.keys(BRAND_MARKS)).join(', ') || 'none'}, extra ${without(Object.keys(BRAND_MARKS), BRAND_MODULE_ICONS).join(', ') || 'none'}.`)
}
for (const slug of BRAND_MODULE_ICONS) {
  const path = (BRAND_MARKS as Record<string, { path: string } | undefined>)[slug]?.path
  if (path !== undefined && !/^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]+$/.test(path)) said.push(`The brand mark ${slug} is not path data alone.`)
}
for (const key of MODULE_ICONS) {
  if (!renderToStaticMarkup(<ModuleIcon icon={key} name="M" />).includes(`data-module-icon="${key}"`)) said.push(`The module icon ${key} is drawn as the fallback initial, not as itself.`)
}

process.exit(report('src/canvas', said, `Every icon the protocol names is drawn: ${PROTOCOL_HEADER_ICONS.length} header icons, ${MODULE_ICONS.length} module icons.`))
