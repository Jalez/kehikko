/** `features/containers.feature`: arranging containers. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { TILE_COLUMNS, TILE_LEAST_ROWS, TILE_ROWS } from '../../src/shared/columns.ts'
import { CANVAS_ROWS, COLUMNS } from '../../src/shared/fit.ts'
import { FOLDED_ROWS } from '../../src/shared/folded.ts'
import { Agent } from '../harness/screens.ts'
import type { Kehikot } from '../harness/world.ts'

const ALPHA = 'kehikot.alpha'
const PLACED = { i: ALPHA, x: 0, y: 0, w: 6, h: 8 }
const MOVED = { i: ALPHA, x: 4, y: 2, w: 9, h: 8 }

/** What an agent reads of Alpha's container on the kehikko I have open: its lines of `read_canvas`, under its name. */
async function alphaRead(w: Kehikot): Promise<string> {
  const lines = (await new Agent(w.host).must('read_canvas')).split('\n')
  const at = lines.findIndex((one) => one.includes(ALPHA))
  expect(at, lines.join('\n')).toBeGreaterThanOrEqual(0)
  const indent = (line: string) => line.length - line.trimStart().length
  const block = [lines[at]!]
  for (const line of lines.slice(at + 1)) {
    if (!line.trim() || indent(line) <= indent(lines[at]!)) break
    block.push(line)
  }
  return block.join('\n')
}

/* Forty: more than the thirty-two that tiles of `TILE_ROWS` hold, eight across and four down. */
const MANY = 40
const ACROSS = COLUMNS / TILE_COLUMNS
const MANY_H = Math.floor(CANVAS_ROWS / Math.ceil(MANY / ACROSS))
const MANY_IDS = Array.from({ length: MANY }, (_, n) => `kehikot.many${n}`)
const MANY_PLACED = MANY_IDS.map((i, n) => ({ i, x: (n % ACROSS) * TILE_COLUMNS, y: Math.floor(n / ACROSS) * MANY_H, w: TILE_COLUMNS, h: MANY_H, wish: MANY_H, collapsed: false }))

/** Each of the forty as an agent reads it in `read_canvas`: its line (id and marks), then its row and height under it. */
async function manyRead(w: Kehikot): Promise<{ i: string; y: number; w: number; h: number; tile: boolean }[]> {
  const lines = (await new Agent(w.host).must('read_canvas')).split('\n')
  return MANY_IDS.map((i) => {
    const at = lines.findIndex((one) => one.trimStart().split(' ')[0] === i)
    const size = /at column \d+, row (\d+); (\d+) wide and (\d+) tall/.exec(lines[at + 1] ?? '')
    expect(size, lines.join('\n')).not.toBeNull()
    return { i, y: Number(size![1]), w: Number(size![2]), h: Number(size![3]), tile: lines[at]!.includes('a tile') }
  })
}

const at = (p: { x: number; y: number; w: number; h: number }) => `at column ${p.x}, row ${p.y}; ${p.w} wide and ${p.h} tall`

export const containersSteps = defineSteps<Kehikot>((define) => {
  define('the module Alpha is installed, and I have opened the app on my project', async (w) => {
    await w.host.addModule(ALPHA, 'Alpha')
    await w.person.openProject(w.host.project)
  })
  for (const sentence of ['I place Alpha on the kehikko', 'I have placed Alpha on the kehikko']) define(sentence, (w) => w.person.arrange([PLACED]))
  define('an agent reads Alpha on the kehikko where I placed it', async (w) => {
    expect(await alphaRead(w)).toContain(at(PLACED))
  })
  define('I move Alpha and make it wider', (w) => w.person.arrange([MOVED]))
  define('an agent reads Alpha at its new place and size', async (w) => {
    expect(await alphaRead(w)).toContain(at(MOVED))
  })
  /* As the page folds one: drawn at its header's height, and wishing for the height it had. */
  define("I fold Alpha's container", (w) => w.person.arrange([{ ...PLACED, h: FOLDED_ROWS, wish: PLACED.h, collapsed: true }]))
  define('an agent reads Alpha folded to its header, where it was', async (w) => {
    const line = await alphaRead(w)
    expect(line).toContain('folded to its header')
    expect(line).toContain(`at column ${PLACED.x}, row ${PLACED.y}`)
  })
  define("I expand Alpha's container", (w) => w.person.arrange([{ ...PLACED, wish: PLACED.h, collapsed: false }]))
  define('forty containers, eight across, fill the kehikko I have open', async (w) => {
    await w.person.openProject(w.host.project)
    await w.person.arrange(MANY_PLACED)
  })
  define('an agent makes every one of them a tile', (w) => new Agent(w.host).must('fold_modules', { tile: MANY_IDS }))
  define('an agent reads all forty as tiles of one height, none reaching past the bottom of the kehikko', async (w) => {
    const read = await manyRead(w)
    const heights = new Set(read.map((one) => one.h))
    expect(read.every((one) => one.tile), JSON.stringify(read)).toBe(true)
    expect([...heights]).toHaveLength(1)
    const [tall] = [...heights]
    /* Five down: the rows shared out, under a tile's own twelve and never under the least a tile is. */
    expect(tall!).toBeLessThan(TILE_ROWS)
    expect(tall!).toBeGreaterThanOrEqual(TILE_LEAST_ROWS)
    for (const one of read) expect(one.y + one.h, one.i).toBeLessThanOrEqual(CANVAS_ROWS)
  })
  define('an agent puts every one of them back', (w) => new Agent(w.host).must('fold_modules', { unfold: MANY_IDS }))
  define('an agent reads all forty where they were, at the height they had', async (w) => {
    const read = await manyRead(w)
    expect(read.map(({ i, y, w: wide, h, tile }) => ({ i, y, w: wide, h, tile }))).toEqual(MANY_PLACED.map(({ i, y, w: wide, h }) => ({ i, y, w: wide, h, tile: false })))
  })
  define('an agent reads Alpha open again, as tall as before', async (w) => {
    const line = await alphaRead(w)
    expect(line).not.toContain('folded to its header')
    expect(line).toContain(at(PLACED))
  })
})
