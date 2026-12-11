import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { call, type Door } from '../server/mcp/mcp.ts'
import { createCanvas, open } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'
import { jumpOrderIn } from '../src/host/canvasesClient.ts'
import { SECTION_SCOPE, SETTINGS_SECTIONS, SUB_SPACE_RUNS_TARGETS } from '../src/shared/agentSettings.ts'
import { settingsJumpIn, settingsOrderIn } from '../src/shared/settingsJump.ts'

/* An agent opening the person's project settings at Sub-space runs, a field lit; nothing changed (#700). */

const root = mkdtempSync(join(tmpdir(), 'kehikko-settings-jump-'))
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('the page and its fields', () => {
  test('Sub-space runs is a project page of its own', () => {
    expect(SETTINGS_SECTIONS).toContain('runs')
    expect(SECTION_SCOPE.runs).toBe('project')
  })

  test('what an agent names, read strictly', () => {
    expect(settingsJumpIn({ page: 'sub-space-runs' })).toEqual({ ok: true, settings: { section: 'runs', target: SUB_SPACE_RUNS_TARGETS.page }, title: 'Sub-space runs', field: null })
    expect(settingsJumpIn({ page: 'sub-space-runs', field: 'depth' })).toMatchObject({ ok: true, settings: { section: 'runs', target: SUB_SPACE_RUNS_TARGETS.depth }, field: 'depth' })
    for (const bad of [null, 'sub-space-runs', { page: 'tools' }, { page: 'sub-space-runs', field: 'answersForMe' }, { page: 'constructor' }, { page: 'sub-space-runs', field: 'constructor' }]) {
      expect(settingsJumpIn(bad).ok).toBe(false)
    }
  })

  test('what the page takes off the stream: only a page and control it knows', () => {
    expect(settingsOrderIn({ section: 'runs', target: SUB_SPACE_RUNS_TARGETS.atWork })).toEqual({ settings: { section: 'runs', target: SUB_SPACE_RUNS_TARGETS.atWork } })
    expect(settingsOrderIn({ section: 'tools', target: SUB_SPACE_RUNS_TARGETS.atWork })).toEqual({})
    expect(settingsOrderIn({ section: 'runs', target: 'github-share' })).toEqual({})
    expect(jumpOrderIn({ page: 'p', id: 'j1', settings: { section: 'runs', target: SUB_SPACE_RUNS_TARGETS.page } }, 'p')).toEqual({ id: 'j1', settings: { section: 'runs', target: SUB_SPACE_RUNS_TARGETS.page } })
  })
})

describe('jump with settings', () => {
  const world = () => {
    const dir = join(root, `p${Math.random().toString(36).slice(2)}`)
    mkdirSync(dir)
    const db = open(':memory:')
    const added = addProject(db, dir, 'p')
    if (!added.ok) throw new Error(added.why)
    const screen = createCanvas(db, 'Main', added.project.id)
    const orders: unknown[] = []
    const door = {
      db,
      which: () => ({ ok: true, id: screen.id }),
      wake: () => {},
      epicsChanged: () => {},
      dispositionsChanged: () => {},
      seen: async () => [],
      jumps: new Map(),
      now: () => 1_000_000,
      log: () => {},
      headers: { jump: async (kehikko: number, order: unknown) => (orders.push({ kehikko, order }), { ok: true, why: '' }) },
    } as unknown as Door
    return { door, orders, screen }
  }

  test('opens the project settings on the page on screen at the field, and changes nothing', async () => {
    const one = world()
    const went = await call('jump', { settings: { page: 'sub-space-runs', field: 'atWork' } }, one.door)
    expect(went.failed).toBe(false)
    expect(went.text).toContain('Opened the person’s project settings at Sub-space runs, the field atWork lit. Nothing was changed')
    expect(one.orders).toEqual([{ kehikko: one.screen.id, order: { settings: { section: 'runs', target: SUB_SPACE_RUNS_TARGETS.atWork } } }])
  })

  test('refused: a page or field it does not know, or with a place too; paced as every jump', async () => {
    const one = world()
    expect((await call('jump', { settings: { page: 'tools' } }, one.door)).text).toContain('settings.page is one of sub-space-runs')
    expect((await call('jump', { settings: { page: 'sub-space-runs' }, space: 'auth' }, one.door)).text).toContain('name one or the other')
    expect(one.orders).toEqual([])
    expect((await call('jump', { settings: { page: 'sub-space-runs' } }, one.door)).failed).toBe(false)
    expect((await call('jump', { settings: { page: 'sub-space-runs' } }, one.door)).failed).toBe(true)
  })
})
