/** `features/containers.feature`: arranging containers. */
import { expect } from 'bun:test'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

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
  define('an agent reads Alpha open again, as tall as before', async (w) => {
    const line = await alphaRead(w)
    expect(line).not.toContain('folded to its header')
    expect(line).toContain(at(PLACED))
  })
})
