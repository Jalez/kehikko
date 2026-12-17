import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LIMITS } from 'kehikot-module-protocol'

import {
  createCanvas,
  databaseFile,
  deleteCanvas,
  editCanvas,
  ensureCanvases,
  keepState,
  readState,
  readSubject,
  listCanvases,
  open,
  setSubject,
} from '../server/projects/canvases.ts'

/**
 * The canvases survive everything: a reload, a restart, a cleared browser.
 *
 * That is the whole reason there is a database, and most of what is below is
 * about the second half of that sentence — the arrangement used to live in
 * `localStorage`, where clearing a browser destroyed work somebody named.
 */

let db: Database
beforeEach(() => {
  db = open(':memory:')
})
afterEach(() => {
  db.close()
})

describe('a canvas is a name and an arrangement', () => {
  test('what is written comes back', () => {
    const made = createCanvas(db, 'the wire')
    editCanvas(db, made.id, {
      placements: [
        { i: 'kehikot.mapmaker', x: 0, y: 0, w: 5, h: 12, grow: false, pinned: false, prompt: '', promptFor: null, collapsed: false, wish: 12, selected: false, filters: {}, refreshEvery: null, version: null, scope: null },
        { i: 'kehikot.references', x: 5, y: 0, w: 7, h: 20, grow: false, pinned: false, prompt: '', promptFor: null, collapsed: false, wish: 20, selected: false, filters: {}, refreshEvery: null, version: null, scope: null },
      ],
    })

    const [canvas] = listCanvases(db)
    expect(canvas?.name).toBe('the wire')
    expect(canvas?.placements).toEqual([
      { i: 'kehikot.mapmaker', x: 0, y: 0, w: 5, h: 12, grow: false, pinned: false, prompt: '', promptFor: null, collapsed: false, wish: 12, selected: false, filters: {}, refreshEvery: null, version: null, scope: null },
      { i: 'kehikot.references', x: 5, y: 0, w: 7, h: 20, grow: false, pinned: false, prompt: '', promptFor: null, collapsed: false, wish: 20, selected: false, filters: {}, refreshEvery: null, version: null, scope: null },
    ])
  })

  test('a rearrangement replaces the arrangement rather than adding to it', () => {
    const made = createCanvas(db, 'one')
    editCanvas(db, made.id, { placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10 }] })
    editCanvas(db, made.id, { placements: [{ i: 'a.two', x: 0, y: 0, w: 6, h: 10 }] })

    expect(listCanvases(db)[0]?.placements.map((p) => p.i)).toEqual(['a.two'])
  })

  test('an edit that names nothing changes nothing', () => {
    const made = createCanvas(db, 'one')
    editCanvas(db, made.id, { placements: [{ i: 'a.one', x: 1, y: 2, w: 6, h: 10 }] })
    editCanvas(db, made.id, {})

    const [canvas] = listCanvases(db)
    expect(canvas?.name).toBe('one')
    expect(canvas?.placements).toHaveLength(1)
  })

  test('the subject can be cleared, which is different from not mentioning it', () => {
    const project = aProject()
    setSubject(db, project, { epic: 'modes-are-modules' })
    setSubject(db, project, { selection: ['gh#1'] })
    expect(readSubject(db, project)?.epic).toBe('modes-are-modules')
    setSubject(db, project, { epic: null })
    expect(readSubject(db, project)?.epic).toBeNull()
  })

  test('editing a canvas that is not there says so instead of making one', () => {
    expect(editCanvas(db, 999, { name: 'ghost' })).toBeNull()
    expect(listCanvases(db)).toHaveLength(0)
  })
})

describe('a name that is only spaces is a slip of the hand, not a rename', () => {
  test('the previous name is kept', () => {
    const made = createCanvas(db, 'the wire')
    editCanvas(db, made.id, { name: '   ' })
    expect(listCanvases(db)[0]?.name).toBe('the wire')
  })

  test('a new canvas with no name given still has one', () => {
    expect(createCanvas(db).name).toBe('canvas')
    expect(createCanvas(db, '  ').name).toBe('canvas')
  })

  test('a name is trimmed and bounded, because it is shown in a switcher', () => {
    const made = createCanvas(db, `  ${'x'.repeat(200)}  `)
    expect(made.name.length).toBe(60)
  })
})

describe('what arrives over HTTP is not what is written', () => {
  test('a placement naming something that is not a module id is dropped', () => {
    const made = createCanvas(db, 'one')
    editCanvas(db, made.id, {
      placements: [
        { i: 'Not An Id', x: 0, y: 0, w: 6, h: 10 },
        { i: 'a.fine', x: 0, y: 0, w: 6, h: 10 },
      ],
    })
    expect(listCanvases(db)[0]?.placements.map((p) => p.i)).toEqual(['a.fine'])
  })

  test('the same module twice is once, because a canvas cannot show two of it', () => {
    const made = createCanvas(db, 'one')
    editCanvas(db, made.id, {
      placements: [
        { i: 'a.one', x: 0, y: 0, w: 6, h: 10 },
        { i: 'a.one', x: 6, y: 0, w: 6, h: 10 },
      ],
    })
    expect(listCanvases(db)[0]?.placements).toHaveLength(1)
  })

  test('a rectangle no host could lay out is brought back into range', () => {
    const made = createCanvas(db, 'one')
    editCanvas(db, made.id, {
      placements: [{ i: 'a.one', x: -5, y: 0, w: 0, h: 1e9 } as never],
    })
    expect(listCanvases(db)[0]?.placements[0]).toEqual({ i: 'a.one', x: 0, y: 0, w: 1, h: 400, grow: false, pinned: false, prompt: '', promptFor: null, collapsed: false, wish: 400, selected: false, filters: {}, refreshEvery: null, version: null, scope: null })
  })

  test('a number that is not one does not become NaN in the database', () => {
    const made = createCanvas(db, 'one')
    editCanvas(db, made.id, {
      placements: [{ i: 'a.one', x: 'over there', y: null, w: undefined, h: 5 } as never],
    })
    expect(listCanvases(db)[0]?.placements[0]).toEqual({ i: 'a.one', x: 0, y: 0, w: 1, h: 5, grow: false, pinned: false, prompt: '', promptFor: null, collapsed: false, wish: 5, selected: false, filters: {}, refreshEvery: null, version: null, scope: null })
  })
})

describe('following the module’s height is a property of one container', () => {
  test('it is off unless it was asked for', () => {
    const made = createCanvas(db, 'one')
    editCanvas(db, made.id, { placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10 }] })
    expect(listCanvases(db)[0]?.placements[0]?.grow).toBe(false)
  })

  test('it is written and read back', () => {
    const made = createCanvas(db, 'one')
    editCanvas(db, made.id, { placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10, grow: true }] })
    expect(listCanvases(db)[0]?.placements[0]?.grow).toBe(true)

    editCanvas(db, made.id, { placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10, grow: false, pinned: false, prompt: '', promptFor: null, collapsed: false, wish: 10, selected: false, filters: {}, refreshEvery: null, version: null, scope: null }] })
    expect(listCanvases(db)[0]?.placements[0]?.grow).toBe(false)
  })

  test('anything that is not exactly true is off', () => {
    /* It arrives over HTTP. A string, a number or a missing field must not
       switch on something that resizes somebody's container. */
    const made = createCanvas(db, 'one')
    for (const grow of ['true', 1, {}, [], 'yes']) {
      editCanvas(db, made.id, {
        placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10, grow } as never],
      })
      expect(listCanvases(db)[0]?.placements[0]?.grow).toBe(false)
    }
  })

  test('the same module can follow on one canvas and hold its size on another', () => {
    const one = createCanvas(db, 'one')
    const two = createCanvas(db, 'two')
    editCanvas(db, one.id, { placements: [{ i: 'a.shared', x: 0, y: 0, w: 6, h: 10, grow: true }] })
    editCanvas(db, two.id, { placements: [{ i: 'a.shared', x: 0, y: 0, w: 6, h: 10, grow: false, pinned: false, prompt: '', promptFor: null, collapsed: false, wish: 10, selected: false, filters: {}, refreshEvery: null, version: null, scope: null }] })

    const canvases = listCanvases(db)
    expect(canvases[0]?.placements[0]?.grow).toBe(true)
    expect(canvases[1]?.placements[0]?.grow).toBe(false)
  })
})

describe('pinning a container is a fact about the container, not about the module', () => {
  test('it is off unless asked for, and is written and read back', () => {
    const made = createCanvas(db, 'one')
    editCanvas(db, made.id, { placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10 }] })
    expect(listCanvases(db)[0]?.placements[0]?.pinned).toBe(false)

    editCanvas(db, made.id, { placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10, pinned: true }] })
    expect(listCanvases(db)[0]?.placements[0]?.pinned).toBe(true)
  })

  test('anything that is not exactly true is off', () => {
    /* It arrives over HTTP, and this one decides whether a module stops hearing
       about the canvas — not a behaviour to switch on because a string came. */
    const made = createCanvas(db, 'one')
    for (const pinned of ['true', 1, {}, [], 'yes']) {
      editCanvas(db, made.id, {
        placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10, pinned } as never],
      })
      expect(listCanvases(db)[0]?.placements[0]?.pinned).toBe(false)
    }
  })

  test('the same module can be pinned on one canvas and following on another', () => {
    /* The entire use: two containers on two epics, side by side, to compare. It is
       per placement for exactly this, where a module's kept state is not. */
    const one = createCanvas(db, 'one')
    const two = createCanvas(db, 'two')
    editCanvas(db, one.id, { placements: [{ i: 'a.shared', x: 0, y: 0, w: 6, h: 10, pinned: true }] })
    editCanvas(db, two.id, { placements: [{ i: 'a.shared', x: 0, y: 0, w: 6, h: 10, pinned: false }] })

    const canvases = listCanvases(db)
    expect(canvases[0]?.placements[0]?.pinned).toBe(true)
    expect(canvases[1]?.placements[0]?.pinned).toBe(false)
  })

  test('pinning and following-the-height are independent', () => {
    const made = createCanvas(db, 'one')
    editCanvas(db, made.id, {
      placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10, grow: true, pinned: false }],
    })
    const [canvas] = listCanvases(db)
    expect(canvas?.placements[0]?.grow).toBe(true)
    expect(canvas?.placements[0]?.pinned).toBe(false)
  })
})

describe('a prompt is written on one container and aimed at another', () => {
  test('what is written comes back, with its target', () => {
    const made = createCanvas(db, 'one')
    editCanvas(db, made.id, {
      placements: [
        { i: 'a.author', x: 0, y: 0, w: 6, h: 10, prompt: 'be terse', promptFor: 'a.reader' },
      ],
    })
    const [container] = listCanvases(db)[0]!.placements
    expect(container?.prompt).toBe('be terse')
    expect(container?.promptFor).toBe('a.reader')
  })

  test('nothing written is an empty string and nobody aimed at is null', () => {
    const made = createCanvas(db, 'one')
    editCanvas(db, made.id, { placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10 }] })
    const [container] = listCanvases(db)[0]!.placements
    expect(container?.prompt).toBe('')
    expect(container?.promptFor).toBeNull()
  })

  test('a target that is not a module id is nobody, rather than a row keyed to nonsense', () => {
    const made = createCanvas(db, 'one')
    for (const promptFor of ['Not An Id', 42, {}, 'has spaces']) {
      editCanvas(db, made.id, {
        placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10, prompt: 'x', promptFor } as never],
      })
      expect(listCanvases(db)[0]?.placements[0]?.promptFor).toBeNull()
    }
  })

  test('a prompt longer than the bound is clipped rather than refused', () => {
    /* The opposite of a ref, deliberately: a clipped ref is a DIFFERENT ref
       filed against work nobody meant, while a clipped prompt is the person's
       own text and they are the one who will see it end mid-sentence. */
    const made = createCanvas(db, 'one')
    editCanvas(db, made.id, {
      placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10, prompt: 'x'.repeat(20_000) }],
    })
    expect(listCanvases(db)[0]?.placements[0]?.prompt.length).toBe(8 * 1024)
  })

  test('the same module carries different prompts on two kehikot', () => {
    const one = createCanvas(db, 'one')
    const two = createCanvas(db, 'two')
    editCanvas(db, one.id, {
      placements: [{ i: 'a.shared', x: 0, y: 0, w: 6, h: 10, prompt: 'here', promptFor: 'a.b' }],
    })
    editCanvas(db, two.id, {
      placements: [{ i: 'a.shared', x: 0, y: 0, w: 6, h: 10, prompt: 'there', promptFor: 'a.b' }],
    })
    const canvases = listCanvases(db)
    expect(canvases[0]?.placements[0]?.prompt).toBe('here')
    expect(canvases[1]?.placements[0]?.prompt).toBe('there')
  })
})

describe('a database written before a column existed still opens', () => {
  test('the column is added and what was already stored keeps its meaning', () => {
    /* Canvases live on somebody's own disk. A schema that moved is not a reason
       to lose them, and `create table if not exists` does nothing at all to a
       table that is already there with fewer columns — so the migration is the
       thing under test here, not the table definition. */
    const file = join(tmpdir(), `kehikko-migration-${process.pid}.sqlite`)
    rmSync(file, { force: true })

    const before = new Database(file, { create: true })
    /* Written to be read once: nothing here has to survive a power cut. Synced, this was 16 of the test's 21
       waits for the disk, and on a CI runner whose disk took a quarter of a second for each, all of its time. */
    before.exec('pragma synchronous = off')
    before.exec(`
      create table canvases (
        id integer primary key autoincrement, name text not null,
        rank integer not null, epic text, project text
      );
      create table placements (
        canvas integer not null references canvases(id) on delete cascade,
        module text not null, x integer not null, y integer not null,
        w integer not null, h integer not null,
        primary key (canvas, module)
      );
    `)
    before.query('insert into canvases (id, name, rank) values (1, ?, 1)').run('from before')
    before.query('insert into placements (canvas, module, x, y, w, h) values (1, ?, 0, 0, 6, 10)').run(
      'a.old',
    )
    before.close()

    const after = open(file)
    const [canvas] = listCanvases(after)
    expect(canvas?.name).toBe('from before')
    /* Ten of the old twenty-eight rows is twenty of the fifty-six (`finerRows`),
       and six of the old twelve columns twelve of the twenty-four (`finerColumns`). */
    expect(canvas?.placements[0]).toEqual({ i: 'a.old', x: 0, y: 0, w: 12, h: 20, grow: false, pinned: false, prompt: '', promptFor: null, collapsed: false, wish: 20, selected: false, filters: {}, refreshEvery: null, version: null, scope: null })

    /* And opening it a second time is not an error, and moves nothing again. */
    after.close()
    const again = open(file)
    expect(listCanvases(again)[0]?.placements[0]?.grow).toBe(false)
    expect(listCanvases(again)[0]?.placements[0]).toMatchObject({ h: 20, wish: 20 })
    again.close()
    rmSync(file, { force: true })
    rmSync(`${file}-wal`, { force: true })
    rmSync(`${file}-shm`, { force: true })
  })

  test('an open cut short changes nothing, so the next one still moves what each project is about', () => {
    /* What a project is about moves off its kehikot once, on the open that adds the column for it. Cut short
       after the column and before the move, the column said it was done and every project lost it. */
    const dir = mkdtempSync(join(tmpdir(), 'kehikko-cut-short-'))
    const file = join(dir, 'frame.sqlite')
    try {
      const before = new Database(file, { create: true })
      before.exec('pragma synchronous = off')
      before.exec(`
        create table projects (id integer primary key autoincrement, name text not null, path text not null unique, rank integer not null, uid text);
        create table canvases (id integer primary key autoincrement, name text not null, rank integer not null, epic text, project_id integer);
        insert into projects (id, name, path, rank, uid) values (1, 'one', '/one', 1, 'same'), (2, 'two', '/two', 2, 'same');
        insert into canvases (name, rank, epic, project_id) values ('from before', 1, 'auth', 1);
      `)
      before.close()

      /* Two projects with one id: the unique index, some way in, cannot be made. */
      expect(() => open(file)).toThrow()

      const mended = new Database(file)
      expect(mended.query<{ name: string }, []>('pragma table_info(projects)').all().map((one) => one.name)).toEqual(['id', 'name', 'path', 'rank', 'uid'])
      mended.exec("update projects set uid = 'other' where id = 2")
      mended.close()

      const after = open(file)
      expect(readSubject(after, 1)?.epic).toBe('auth')
      after.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('a selection is what somebody picked out, and the host holds it without reading it', () => {
  test('what is set comes back', () => {
    const project = aProject()
    setSubject(db, project, { selection: ['gh#131', 'gh#105'] })
    expect(readSubject(db, project)?.selection).toEqual(['gh#131', 'gh#105'])
  })

  test('nothing selected is a state, and an empty list is how it is reached', () => {
    const project = aProject()
    expect(readSubject(db, project)?.selection).toEqual([])
    setSubject(db, project, { selection: ['gh#131'] })
    setSubject(db, project, { selection: [] })
    expect(readSubject(db, project)?.selection).toEqual([])
  })

  test('the same ref twice is once — a duplicate is the same pick, not a second one', () => {
    const project = aProject()
    setSubject(db, project, { selection: ['gh#1', 'gh#1', 'gh#2'] })
    expect(readSubject(db, project)?.selection).toEqual(['gh#1', 'gh#2'])
  })

  test('anything that is not a usable ref is dropped rather than stored', () => {
    const project = aProject()
    setSubject(db, project, { selection: ['gh#1', '', '   ', 42, null, 'x'.repeat(500)] as never })
    expect(readSubject(db, project)?.selection).toEqual(['gh#1'])
  })

  test('a column somebody edited by hand does not take the project down with it', () => {
    const project = aProject()
    for (const junk of ['{ not json', '"a string"', '{"refs":[]}', '17']) {
      db.query('update projects set selection = ? where id = ?').run(junk, project)
      expect(readSubject(db, project)?.selection).toEqual([])
    }
  })

  test('a different epic clears it, and the same epic again keeps it', () => {
    const project = aProject()
    setSubject(db, project, { epic: 'one', selection: ['gh#1'] })
    setSubject(db, project, { epic: 'one' })
    expect(readSubject(db, project)?.selection).toEqual(['gh#1'])
    setSubject(db, project, { epic: 'two' })
    expect(readSubject(db, project)).toEqual({ epic: 'two', parts: [], selection: [] })
  })
})

describe("a module's own kept state, which the host does not read", () => {
  test('what is kept comes back verbatim', () => {
    keepState(db, 'kehikot.references', '{"kind":"change","state":"merged"}')
    expect(readState(db, 'kehikot.references')).toBe('{"kind":"change","state":"merged"}')
  })

  test('nothing kept is null, which is not the same as an empty string', () => {
    expect(readState(db, 'kehikot.never-wrote')).toBeNull()
    keepState(db, 'kehikot.wrote-nothing', '')
    expect(readState(db, 'kehikot.wrote-nothing')).toBe('')
  })

  test('keeping again replaces, because there is one state and not a history', () => {
    keepState(db, 'a.module', 'first')
    keepState(db, 'a.module', 'second')
    expect(readState(db, 'a.module')).toBe('second')
  })

  test('one module cannot read another by keeping something', () => {
    keepState(db, 'a.one', 'mine')
    expect(readState(db, 'a.two')).toBeNull()
  })

  test('it is per module and not per canvas, so switching canvases changes nothing', () => {
    /* A module's page is loaded once and shown wherever it is placed, so one
       module is one document with one set of preferences. */
    const one = createCanvas(db, 'one')
    const two = createCanvas(db, 'two')
    keepState(db, 'a.module', 'kept')
    editCanvas(db, one.id, { placements: [{ i: 'a.module', x: 0, y: 0, w: 6, h: 10 }] })
    editCanvas(db, two.id, { placements: [{ i: 'a.module', x: 0, y: 0, w: 6, h: 10 }] })
    expect(readState(db, 'a.module')).toBe('kept')
  })

  test('more than the bound is clipped rather than refused', () => {
    /* The opposite of what happens to a ref, and deliberately: a clipped ref is
       a DIFFERENT ref, while a clipped blob is a module's own business and it
       is the one that will notice. */
    keepState(db, 'a.module', 'x'.repeat(10_000))
    expect(readState(db, 'a.module')?.length).toBe(4 * 1024)
  })
})

describe('removing a canvas', () => {
  test('its placements go with it, so nothing is left keyed to a canvas that is gone', () => {
    const one = createCanvas(db, 'one')
    const two = createCanvas(db, 'two')
    editCanvas(db, one.id, { placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10 }] })
    editCanvas(db, two.id, { placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10 }] })

    expect(deleteCanvas(db, one.id)).toBe('deleted')
    expect(db.query<{ canvas: number }, [string]>('select canvas from placements where module = ?').all('a.one').map((row) => row.canvas)).toEqual([two.id])
  })

  test('the only canvas is refused, because this host with no canvas has no state to be in', () => {
    const only = createCanvas(db, 'one')
    expect(deleteCanvas(db, only.id)).toBe('the-last-one')
    expect(listCanvases(db)).toHaveLength(1)
  })

  test('a canvas that is not there is said so rather than reported as removed', () => {
    createCanvas(db, 'one')
    createCanvas(db, 'two')
    expect(deleteCanvas(db, 999)).toBe('no-such-canvas')
  })
})

describe('a first run has a canvas without anybody making one', () => {
  test('an empty database gets exactly one', () => {
    expect(ensureCanvases(db)).toHaveLength(1)
    /* And asking twice does not make a second. */
    expect(ensureCanvases(db)).toHaveLength(1)
  })

  test('a database with canvases in it is left exactly as it is', () => {
    createCanvas(db, 'mine')
    expect(ensureCanvases(db).map((canvas) => canvas.name)).toEqual(['mine'])
  })
})

describe('canvases are shown in the order they were made', () => {
  test('a new one goes last, where a person looks for a thing they just made', () => {
    createCanvas(db, 'one')
    createCanvas(db, 'two')
    createCanvas(db, 'three')
    expect(listCanvases(db).map((canvas) => canvas.name)).toEqual(['one', 'two', 'three'])
  })
})

/**
 * A folded container, and what it wished for.
 *
 * The two things worth storing are that it IS folded and what height its owner
 * asked for, and the second is the one with an argument behind it: a container
 * that unfolded to a default height would move everything below it on
 * somebody's canvas, having been asked only to come back. The wish is stored
 * for every container and not only a folded one — see `Placement.wish` — so
 * that a container squeezed by a neighbour comes back when the neighbour goes.
 */
describe('a container folded down to its header', () => {
  test('both facts survive a round trip', () => {
    const made = createCanvas(db, 'folded')
    editCanvas(db, made.id, {
      placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 1, collapsed: true, wish: 14 }],
    })
    expect(listCanvases(db)[0]?.placements[0]).toEqual({
      i: 'a.one',
      x: 0,
      y: 0,
      w: 6,
      h: 1,
      grow: false,
      pinned: false,
      prompt: '',
      promptFor: null,
      collapsed: true,
      wish: 14,
      selected: false,
      filters: {},
      refreshEvery: null,
      version: null,
      scope: null,
    })
  })

  test('an arrangement written before folding existed reads as open, wishing for what it has', () => {
    /* Every container in every database on somebody's machine today. A missing
       flag is not an error; it is what those containers have been doing all
       along — and what they have been drawing is what they ask for. */
    const made = createCanvas(db, 'older')
    editCanvas(db, made.id, { placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10 }] })
    const placement = listCanvases(db)[0]?.placements[0]
    expect(placement?.collapsed).toBe(false)
    expect(placement?.wish).toBe(10)
  })

  test('an open container squeezed below its wish keeps the wish', () => {
    /* The fact the whole design exists to keep. `h` is what a neighbour left
       it; `wish` is what it asked for; the row stores both. */
    const made = createCanvas(db, 'squeezed')
    editCanvas(db, made.id, { placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 8, wish: 18 }] })
    expect(listCanvases(db)[0]?.placements[0]).toMatchObject({ h: 8, wish: 18, collapsed: false })
  })

  test('anything but a literal true leaves the container open', () => {
    /* The same rule `grow` and `pinned` are held to. A flag arriving from a page
       as a string or a number must not fold somebody's container. */
    const made = createCanvas(db, 'sloppy')
    editCanvas(db, made.id, {
      placements: [
        { i: 'a.one', x: 0, y: 0, w: 6, h: 10, collapsed: 'yes' as unknown as boolean },
      ],
    })
    expect(listCanvases(db)[0]?.placements[0]?.collapsed).toBe(false)
  })

  test('a wish is bounded exactly like a height', () => {
    /* It is what `h` is drawn TOWARDS, and a wish of a hundred thousand rows is
       not a height anybody chose. */
    const made = createCanvas(db, 'silly')
    editCanvas(db, made.id, {
      placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 1, collapsed: true, wish: 99_999 }],
    })
    expect(listCanvases(db)[0]?.placements[0]?.wish).toBe(400)
  })

  /*
   * The database on the user's machine was written by a host that stored the
   * remembered height in `open_h`, for folded containers only, and nothing at
   * all for open ones. Opening it with this host has to give every row its
   * wish once — what it remembered while folded, or else the height it draws —
   * so the arrangement they had opens as the arrangement they had.
   */
  test('a database from before wishes opens with every container wishing for what it had', () => {
    const file = join(tmpdir(), `frame-${process.pid}-${Date.now()}.sqlite`)
    const before = open(file)
    const made = createCanvas(before, 'old')
    editCanvas(before, made.id, {
      placements: [
        { i: 'a.folded', x: 0, y: 0, w: 6, h: 1, collapsed: true },
        { i: 'a.open', x: 0, y: 1, w: 6, h: 12 },
      ],
    })
    /* Make the rows look the way the old host left them: a remembered height
       for the folded one, and no wish for anybody. */
    before.run("update placements set wish = null, open_h = 14 where module = 'a.folded'")
    before.run("update placements set wish = null where module = 'a.open'")
    before.close()

    const after = open(file)
    const placements = listCanvases(after)[0]!.placements
    expect(placements.find((p) => p.i === 'a.folded')).toMatchObject({ h: 1, collapsed: true, wish: 14 })
    expect(placements.find((p) => p.i === 'a.open')).toMatchObject({ h: 12, collapsed: false, wish: 12 })
    after.close()
    rmSync(file, { force: true })
  })
})

describe('where the file is', () => {
  test('the environment can move it, which is what makes this testable', () => {
    expect(databaseFile({ KEHIKOT_FRAME_DB: '/tmp/somewhere.sqlite' })).toBe('/tmp/somewhere.sqlite')
    expect(databaseFile({ HOME: '/Users/x' })).toMatch(/frame\.sqlite$/)
  })
})

/**
 * A filter choice is part of the arrangement, and that is a decision.
 *
 * The requirement is that a chosen filter survives quitting the app, and the
 * two other places it could have lived cannot do it: a module that has been
 * stopped remembers nothing, and `localStorage` is per browser rather than per
 * container — which is a live bug in the one module that already tried, where
 * every container of it on every canvas shares one choice and overwrites the
 * others. So it goes on the row, beside `collapsed` and `pinned`.
 *
 * The host never learns what any of it means. What is tested here is that a
 * string it does not understand is stored, comes back, and cannot be used to
 * put something in this database that a reader would not expect.
 */
describe('a filter choice is part of the arrangement', () => {
  test('what was chosen comes back', () => {
    const made = createCanvas(db, 'one')
    editCanvas(db, made.id, {
      placements: [{ i: 'a.notifications', x: 0, y: 0, w: 6, h: 10, filters: { scope: 'here' } }],
    })
    expect(listCanvases(db)[0]?.placements[0]?.filters).toEqual({ scope: 'here' })
  })

  test('an arrangement written before filters existed reads as nothing chosen', () => {
    const made = createCanvas(db, 'one')
    editCanvas(db, made.id, { placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10 }] })
    expect(listCanvases(db)[0]?.placements[0]?.filters).toEqual({})
  })

  /*
   * Per CONTAINER, which is the whole reason it is here rather than in
   * `module_state`. Two containers of the same module on two kehikot are two
   * things a person is looking at in two different ways, and a store keyed by
   * module would make them fight.
   */
  test('two kehikot showing the same module keep different choices', () => {
    const one = createCanvas(db, 'one')
    const two = createCanvas(db, 'two')
    editCanvas(db, one.id, {
      placements: [{ i: 'a.notifications', x: 0, y: 0, w: 6, h: 10, filters: { scope: 'here' } }],
    })
    editCanvas(db, two.id, {
      placements: [{ i: 'a.notifications', x: 0, y: 0, w: 6, h: 10, filters: { scope: 'none' } }],
    })
    const canvases = listCanvases(db)
    expect(canvases.find((c) => c.id === one.id)?.placements[0]?.filters).toEqual({ scope: 'here' })
    expect(canvases.find((c) => c.id === two.id)?.placements[0]?.filters).toEqual({ scope: 'none' })
  })

  /*
   * Everything in here was invented by a framed module and passed through a
   * page. The protocol refuses these at the wire; this is the same refusal at
   * the other door, because a value in this column did not necessarily come
   * through that one.
   */
  test('the three ids that are not really keys never reach the column', () => {
    const made = createCanvas(db, 'one')
    const nasty = JSON.parse('{"__proto__": "x", "constructor": "y", "scope": "here"}') as Record<
      string,
      string
    >
    editCanvas(db, made.id, {
      placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10, filters: nasty }],
    })
    expect(listCanvases(db)[0]?.placements[0]?.filters).toEqual({ scope: 'here' })
  })

  test('a choice wider than any offer could have been is cut down', () => {
    const made = createCanvas(db, 'one')
    const wide: Record<string, string> = {}
    for (let n = 0; n < 40; n += 1) wide[`g${n}`] = 'x'
    editCanvas(db, made.id, {
      placements: [{ i: 'a.one', x: 0, y: 0, w: 6, h: 10, filters: wide }],
    })
    const kept = listCanvases(db)[0]?.placements[0]?.filters ?? {}
    expect(Object.keys(kept).length).toBe(12) // STORED_GROUPS: room for groups not on offer
  })

  test('anything that is not a record of strings is no choice at all', () => {
    const made = createCanvas(db, 'one')
    editCanvas(db, made.id, {
      placements: [
        { i: 'a.one', x: 0, y: 0, w: 6, h: 10, filters: ['scope'] as unknown as Record<string, string> },
      ],
    })
    expect(listCanvases(db)[0]?.placements[0]?.filters).toEqual({})
  })

  /*
   * #19: a text group's value is what somebody typed, bounded at FILTER_TEXT.
   * It used to be held to FILTER_ID like an option id, and a search longer
   * than 64 characters worked on screen and was gone after a reload.
   */
  test('a typed query longer than an option id survives, up to FILTER_TEXT', () => {
    const made = createCanvas(db, 'one')
    const query = 'q'.repeat(LIMITS.FILTER_ID + 40)
    const tooLong = 'q'.repeat(LIMITS.FILTER_TEXT + 1)
    editCanvas(db, made.id, {
      placements: [{ i: 'a.refs', x: 0, y: 0, w: 6, h: 10, filters: { search: query, other: tooLong } }],
    })
    expect(listCanvases(db)[0]?.placements[0]?.filters).toEqual({ search: query })
  })

  /* #17: a toggles group's value is a list of option ids. */
  test('a toggles set is kept as a list, and an empty or broken one is not kept', () => {
    const made = createCanvas(db, 'one')
    editCanvas(db, made.id, {
      placements: [
        {
          i: 'a.refs',
          x: 0,
          y: 0,
          w: 6,
          h: 10,
          filters: {
            hide: ['closed-changes', 'wont-do'],
            empty: [],
            /* An option id is a FILTER_ID, so an over-long one is not one. */
            long: ['x'.repeat(LIMITS.FILTER_ID + 1)],
            twice: ['a', 'a'],
            nasty: ['constructor'],
          },
        },
      ],
    })
    expect(listCanvases(db)[0]?.placements[0]?.filters).toEqual({ hide: ['closed-changes', 'wont-do'] })
  })
})

let projects = 0
/** A project row, without the folder checks `addProject` makes: these tests are about the store. */
function aProject(): number {
  projects += 1
  const row = db
    .query<{ id: number }, [string, string]>(
      'insert into projects (name, path, rank) values (?, ?, 1) returning id',
    )
    .get(`p${projects}`, `/nowhere/p${projects}`)
  if (!row) throw new Error('no project')
  return row.id
}
