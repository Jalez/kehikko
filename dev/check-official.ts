/**
 * `bun dev/check-official.ts` (a step of `bun run verify`): `modules.json`, the official module list, is one every host
 * can use.
 *
 * Merging the file to `main` publishes it to every installed app with no release (`server/modules/officialSource.ts`),
 * and an app that cannot read it ignores it whole. So before it merges:
 *
 * - it parses as this host reads it, with no id, port or repository twice, and every repository `owner/name`;
 * - every icon is a key the protocol names (`MODULE_ICONS`), no two modules share one, and none is Kehikot's sparkles;
 * - its layouts stay at version 2, in twelfths, so a released app still reads them, and the built-in layouts are those
 *   with their columns doubled — each filling the width and reaching the bottom of the canvas, and every module in one
 *   on the list or optional;
 * - exactly one entry has `role: inbox`, needing protocol 2.79.0 or later (`inbox:person`), and it is what the bar offers;
 * - every module on it can be made a tile at once, and put back where it was.
 *
 * Replaces, from the unit tests deleted in Jalez/kehikko#1092: `installs.test.ts` ("the one this host ships parses"),
 * `module-icons.test.tsx` (the list's icons), `finer-columns.test.ts` (the published layouts, the built-in ones doubled),
 * `finer-rows.test.ts` (every built-in layout reaches the bottom), `layouts.test.ts` (every module on the list or
 * optional), `inbox-listed.test.ts` and `tile.test.ts` ("every module can be tiled").
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { MODULE_ICONS } from 'kehikot-module-protocol'

import type { Official } from '../server/modules/official.ts'
import type { Wished } from '../src/shared/columns.ts'
import { report } from './ratchet.ts'

/* The host's own modules read `modules.json` where they are imported, and throw on a list they cannot use: imported
   once what can be said from the file itself has been said, so a broken list is named, not only a stack trace. */
const host = async () => ({
  ...(await import('../server/modules/official.ts')),
  ...(await import('../src/host/inboxBar.ts')),
  ...(await import('../src/shared/columns.ts')),
  ...(await import('../src/shared/fit.ts')),
  ...(await import('../src/shared/layouts.ts')),
})
type Host = Awaited<ReturnType<typeof host>>
/** A version 2 layout is written in the twelve columns a canvas had (`COLUMNS_BEFORE`, `src/shared/fit.ts`). */
const TWELVE = 12

const HOST = join(import.meta.dir, '..')
const FILE = 'modules.json'
/** The protocol that has `inbox:person`, which the module with the Inbox role needs. */
const INBOX_PROTOCOL = '2.79.0'

type RawLayout = { id: string; version: number; containers: { module: string; x: number; y: number; w: number; h: number; optional?: boolean }[] }
type Raw = { modules: { id: string; port: number; repo: string; icon?: unknown; role?: unknown; protocol?: unknown }[]; layouts?: RawLayout[] }

const twice = <T>(values: readonly T[]): T[] => [...new Set(values.filter((one, at) => values.indexOf(one) !== at))]

/** `a` is `b` or later, both `major.minor.patch`; false when either is not one. */
function atLeast(a: unknown, b: string): boolean {
  const parts = (v: unknown) => (typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v) ? v.split('.').map(Number) : null)
  const x = parts(a)
  const y = parts(b)!
  if (!x) return false
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i]! > y[i]!
  return true
}

function entries(raw: Raw): string[] {
  const said: string[] = []
  for (const id of twice(raw.modules.map((one) => one.id))) said.push(`${id} is listed twice.`)
  for (const port of twice(raw.modules.map((one) => one.port))) said.push(`Port ${port} is given to more than one module.`)
  for (const repo of twice(raw.modules.map((one) => one.repo))) said.push(`The repository ${repo} is given to more than one module.`)
  for (const one of raw.modules) if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(one.repo)) said.push(`${one.id}: its repository "${one.repo}" is not owner/name.`)
  if (raw.modules.length < 10) said.push(`It lists ${raw.modules.length} modules; the host's list has more than ten.`)
  return said
}

function icons(raw: Raw): string[] {
  const said: string[] = []
  const known = new Set<string>(MODULE_ICONS)
  for (const one of raw.modules) {
    if (typeof one.icon !== 'string') said.push(`${one.id} has no icon: it would be drawn as its initial until it answers.`)
    else if (!known.has(one.icon)) said.push(`${one.id}: its icon "${one.icon}" is not a key the protocol names (MODULE_ICONS), so it is dropped.`)
    if (typeof one.icon === 'string' && one.icon.includes('sparkles')) said.push(`${one.id} uses sparkles, which is Kehikot's own mark, never a module's.`)
  }
  for (const icon of twice(raw.modules.map((one) => one.icon).filter((one): one is string => typeof one === 'string'))) {
    said.push(`${raw.modules.filter((one) => one.icon === icon).map((one) => one.id).join(' and ')} share the icon ${icon}.`)
  }
  return said
}

function published(raw: Raw): string[] {
  const said: string[] = []
  const layouts = raw.layouts ?? []
  if (!layouts.length) return ['It carries no layouts: a host built from it would have none to offer.']
  for (const layout of layouts) {
    if (layout.version !== 2) said.push(`The layout ${layout.id} is version ${layout.version}; a published layout stays at 2, which a released app reads.`)
    for (const c of layout.containers) if (c.x + c.w > TWELVE) said.push(`The layout ${layout.id}: ${c.module} reaches column ${c.x + c.w}, past the ${TWELVE} a version 2 layout is written in.`)
  }
  return said
}

function layouts(raw: Raw, official: readonly Official[], { readBuiltInLayouts, wider, COLUMNS, COLUMNS_BEFORE, CANVAS_ROWS }: Host): string[] {
  const said: string[] = []
  const published = raw.layouts ?? []
  if (COLUMNS_BEFORE !== TWELVE) said.push(`COLUMNS_BEFORE is ${COLUMNS_BEFORE}, not the ${TWELVE} this check holds version 2 layouts to.`)
  const built = readBuiltInLayouts(raw)
  if (!built) return [...said, 'Its layouts do not read as this host reads them (readBuiltInLayouts): a host built from it would not start.']
  for (const layout of published) {
    const ours = built.find((one) => one.id === layout.id)
    const want = JSON.stringify(layout.containers.map((c) => [c.module, wider(c.x), c.y, wider(c.w), c.h]))
    const got = JSON.stringify(ours?.containers.map((c) => [c.module, c.x, c.y, c.w, c.h]))
    if (want !== got) said.push(`The built-in layout ${layout.id} is not the published one with its columns doubled.`)
  }
  if (built.length !== published.length) said.push(`There are ${built.length} built-in layouts for ${published.length} published.`)
  const listed = new Set(official.map((one) => one.id))
  for (const layout of built) {
    const right = Math.max(...layout.containers.map((c) => c.x + c.w))
    const bottom = Math.max(...layout.containers.map((c) => c.y + c.h))
    if (right !== COLUMNS) said.push(`The layout ${layout.id} reaches column ${right}, not the last (${COLUMNS}).`)
    if (bottom !== CANVAS_ROWS) said.push(`The layout ${layout.id} reaches row ${bottom}, not the bottom of the canvas (${CANVAS_ROWS}).`)
    for (const c of layout.containers) if (!listed.has(c.module) && c.optional !== true) said.push(`The layout ${layout.id} places ${c.module}, which is not on the list and not optional.`)
  }
  return said
}

function inbox(official: readonly Official[], { INBOX_ROLE, inboxModuleOf }: Host): string[] {
  const listed = official.filter((one) => one.role === INBOX_ROLE)
  if (listed.length !== 1) return [`${listed.length} entries say role ${INBOX_ROLE}; exactly one is the module the bar offers for the Inbox.`]
  const said: string[] = []
  if (!atLeast(listed[0]!.protocol, INBOX_PROTOCOL)) said.push(`${listed[0]!.id} has role ${INBOX_ROLE} but needs protocol ${String(listed[0]!.protocol)}, not ${INBOX_PROTOCOL} or later (inbox:person).`)
  if (inboxModuleOf([], official)?.id !== listed[0]!.id) said.push(`The bar would not offer ${listed[0]!.id} for the Inbox.`)
  return said
}

/**
 * Every module made a tile at once — as many across as tiles fit, as many rows as that takes — fits the canvas, every
 * tile the same height and none under the least a tile is (`tileRows`), and is put back. No count of its own: the most
 * one canvas holds is the host's (`tilesHeld`), from its columns and rows.
 */
function tiles(official: readonly Official[], { TILE_COLUMNS, TILE_LEAST_ROWS, COLUMNS, CANVAS_ROWS, granted, tops, tiledTo, tileRows, tilesHeld }: Host): string[] {
  const ids = official.map((one) => one.id)
  const across = Math.floor(COLUMNS / TILE_COLUMNS)
  const box = (i: string, at: number): Wished => ({ i, x: (at % across) * TILE_COLUMNS, y: Math.floor(at / across) * 20, w: TILE_COLUMNS, h: 20, wish: 20, collapsed: false })
  const placements = ids.map(box)
  const said: string[] = []
  if (ids.length > tilesHeld()) said.push(`${ids.length} modules as tiles are more than one canvas holds (${tilesHeld()}: ${across} across, ${Math.floor(CANVAS_ROWS / TILE_LEAST_ROWS)} down at ${TILE_LEAST_ROWS} rows).`)
  const made = tiledTo(placements, { tile: ids })
  const heights = granted(made)
  const above = tops(made)
  const tall = tileRows(made)
  for (const one of made) if (!one.tiled || heights.get(one.i) !== tall || tall < TILE_LEAST_ROWS) said.push(`${one.i} is not drawn as a tile when every module is one.`)
  for (const one of made) if ((above.get(one.i) ?? 0) + (heights.get(one.i) ?? 0) > CANVAS_ROWS) said.push(`${one.i} as a tile reaches past the bottom of the canvas.`)
  const back = JSON.stringify(tiledTo(made, { untile: ids }).map(({ i, x, w, wish, tiled }) => ({ i, x, w, wish, tiled })))
  if (back !== JSON.stringify(placements.map(({ i, x, w, wish }) => ({ i, x, w, wish, tiled: undefined })))) said.push('Put back from tiles, the modules are not where they were.')
  return said
}

const said = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 600)
let raw: Raw
try {
  raw = JSON.parse(readFileSync(join(HOST, FILE), 'utf8')) as Raw
  if (!Array.isArray(raw?.modules)) throw new Error('it has no "modules" list')
} catch (error) {
  process.exit(report(FILE, [`It is not a list: ${said(error)}`], ''))
}
const problems = [...entries(raw), ...icons(raw), ...published(raw)]
let official: Official[] = []
try {
  const loaded = await host()
  official = loaded.readOfficial(raw)
  problems.push(...layouts(raw, official, loaded), ...inbox(official, loaded), ...tiles(official, loaded))
} catch (error) {
  problems.push(`A host cannot read it, so every app would ignore it and a host built from it would not start: ${said(error)}`)
}
process.exit(report(FILE, problems, `${FILE}: ${official.length} modules and ${raw.layouts?.length ?? 0} layouts, as every host reads them.`))
