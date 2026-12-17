import { afterEach, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LIMITS, trackerImageResult, trackerShotsOpenResult, trackerShotsResult, type TrackerRow } from 'kehikot-module-protocol'

import { answerCall } from '../server/answers/answers.ts'
import { callDesk, type CallRouteDeps } from '../server/answers/callRoutes.ts'
import { picturesIn } from '../server/trackers/shotArchive.ts'
import { Shots, runOf, type ShotsOptions } from '../server/trackers/shots.ts'
import { zipOf, type ZipEntry } from './fixtures/zip.ts'

const bytes = (start: number[], length = 64) => Uint8Array.from({ length }, (_, i) => start[i] ?? i % 251)
const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const JPG = bytes([0xff, 0xd8, 0xff])
const AVIF = bytes([0, 0, 0, 0x1c, ...Buffer.from('ftypavif')])
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
const entry = (name: string, body: Uint8Array = PNG, more: Partial<ZipEntry> = {}): ZipEntry => ({ name, bytes: body, ...more })

describe('an archive, which is a stranger’s file', () => {
  test('its pictures in order, known by their bytes and never by their name', async () => {
    const found = (await picturesIn(zipOf([entry('b.png'), entry('notes.txt', new TextEncoder().encode('hello')), entry('fake.png', SVG), entry('no-extension', JPG), entry('x.avif', AVIF), entry('kept.png', PNG, { method: 0 })])))!
    expect(found.pictures.map(({ label, mime }) => [label, mime])).toEqual([['b.png', 'image/png'], ['no-extension', 'image/jpeg'], ['kept.png', 'image/png']])
    expect(found.pictures[0]!.bytes).toEqual(PNG)
    expect(found.clipped).toBe(false)
  })

  test('a name is text: its last part, without control characters, cut to fit; a folder is nothing', async () => {
    const found = (await picturesIn(zipOf([entry('../../etc/evil.png'), entry('a\\b\\win.png'), entry('shots/'), entry(`bell\u0007${'x'.repeat(300)}.png`)])))!
    expect(found.pictures.map((one) => one.label.slice(0, 8))).toEqual(['evil.png', 'win.png', 'bellxxxx'])
    expect(found.pictures.every((one) => one.label.length <= LIMITS.TRACKER_LABEL)).toBe(true)
  })

  test('an entry that unpacks to more than it says is stopped, and the others still show', async () => {
    const bomb = new Uint8Array(LIMITS.TRACKER_IMAGE_BYTES + 1024)
    bomb.set(PNG)
    const found = (await picturesIn(zipOf([entry('bomb.png', bomb, { claims: 10 }), entry('good.png')])))!
    expect(found.pictures.map((one) => one.label)).toEqual(['good.png'])
    expect(found.clipped).toBe(true)
  })

  test('unpacking stops at the limit for the whole archive, and at so many entries and pictures', async () => {
    const big = new Uint8Array(LIMITS.TRACKER_IMAGE_BYTES - 1)
    big.set(PNG)
    const heavy = (await picturesIn(zipOf(Array.from({ length: 12 }, (_, i) => entry(`${i}.png`, big)))))!
    expect(heavy.pictures.length).toBe(10)
    expect(heavy.clipped).toBe(true)
    const many = (await picturesIn(zipOf(Array.from({ length: LIMITS.TRACKER_SHOTS + 5 }, (_, i) => entry(`${i}.png`)))))!
    expect(many.pictures.length).toBe(LIMITS.TRACKER_SHOTS)
    expect(many.clipped).toBe(true)
    const late = (await picturesIn(zipOf([...Array.from({ length: LIMITS.TRACKER_SHOTS_ENTRIES }, (_, i) => entry(`${i}.txt`, SVG)), entry('late.png')])))!
    expect(late).toEqual({ pictures: [], clipped: true })
  })

  test('what is no archive, is cut short or is locked gives no picture and never throws', async () => {
    const whole = zipOf([entry('a.png')])
    expect(await picturesIn(new Uint8Array())).toBeNull()
    expect(await picturesIn(PNG)).toBeNull()
    expect(await picturesIn(whole.slice(0, -30))).toBeNull()
    expect((await picturesIn(zipOf([entry('a.png', PNG, { encrypted: true }), entry('b.png', PNG, { method: 99 })])))!.pictures).toEqual([])
    /* Every byte of a small archive turned over, one at a time. */
    for (let at = 0; at < whole.length; at++) {
      const broken = whole.slice()
      broken[at]! ^= 0xff
      const found = await picturesIn(broken)
      expect(found === null || found.pictures.length <= 1).toBe(true)
    }
  })
})

const RUN = 'https://github.com/o/r/actions/runs/500/job/1'
const SHA = 'a'.repeat(40)
const row = (more: Record<string, unknown> = {}, detail: Record<string, unknown> = {}) =>
  ({ ref: 'gh#7', tracker: 'github', host: 'github.com', repo: 'o/r', number: 7, kind: 'change', detail: { headSha: SHA, checks: [{ name: 'shots', state: 'success', url: RUN }, { name: 'ui', state: 'success', url: 'https://www.chromatic.com/build?n=1' }], ...detail }, ...more }) as unknown as TrackerRow
const artifact = (id: number, size: number, more: Record<string, unknown> = {}) => ({ id, name: `shots-${id}`, size_in_bytes: size, expired: false, expires_at: '2026-12-31T04:09:02Z', workflow_run: { id: 500 }, ...more })

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const ZIP = zipOf([entry('one.png'), entry('two.jpg', JPG)])
function make(over: Partial<ShotsOptions> & { rows?: TrackerRow[]; artifacts?: unknown[] } = {}) {
  const dir = over.dir ?? join(mkdtempSync(join(tmpdir(), 'kehikko-shots-')), 'ci-shots')
  dirs.push(dir)
  const asked: string[][] = []
  const fetched: { argv: string[]; limit: number }[] = []
  const logged: string[] = []
  const rows = over.rows ?? [row()]
  const shots = new Shots({
    rowOf: (_root, ref) => rows.find((one) => one.ref === ref),
    off: () => false,
    run: async (argv) => {
      asked.push(argv)
      const artifacts = (over.artifacts ?? [artifact(9, ZIP.length)]) as { id: number }[]
      const one = /actions\/artifacts\/(\d+)$/.exec(argv[2]!)
      const said = one ? artifacts.find((a) => String(a.id) === one[1]) : { total_count: artifacts.length, artifacts }
      return said ? { code: 0, out: JSON.stringify(said), err: '' } : { code: 1, out: '', err: 'gh: Not Found (HTTP 404)' }
    },
    bytes: async (argv, limit) => (fetched.push({ argv, limit }), { code: 0, bytes: ZIP, err: '' }),
    log: (line) => void logged.push(line),
    ...over,
    dir,
  })
  return { shots, dir, asked, fetched, logged }
}
const at = { ref: 'gh#7', run: RUN }

describe('listing a run’s archives', () => {
  test('one read of the tracker, with each size, nothing downloaded and nothing written', async () => {
    const { shots, asked, fetched, dir } = make({ artifacts: [artifact(9, 100), artifact(10, 5, { expired: true })] })
    const got = await shots.list('/p', at)
    expect(trackerShotsResult.parse(got)).toEqual({ outcome: 'listed', archives: [{ id: '9', name: 'shots-9', bytes: 100, held: false, expiresAt: '2026-12-31T04:09:02.000Z' }], clipped: false })
    expect(asked).toEqual([['gh', 'api', `repos/o/r/actions/runs/500/artifacts?per_page=${LIMITS.TRACKER_SHOT_ARCHIVES}`]])
    expect(fetched).toEqual([])
    expect(existsSync(dir)).toBe(false)
  })

  test('every archive past its time is said as expired', async () => {
    expect(await make({ artifacts: [artifact(9, 1, { expired: true })] }).shots.list('/p', at)).toEqual({ outcome: 'declined', why: 'expired' })
  })

  test('only a run of that change’s own checks, judged here: anything else asks the tracker nothing', async () => {
    const { shots, asked } = make()
    const why = async (ref: string, run: string) => ((await shots.list('/p', { ref, run })) as { why?: string }).why
    expect(await why('gh#8', RUN)).toBe('host')
    expect(await why('gh#7', 'https://github.com/o/r/actions/runs/501/job/1')).toBe('host')
    expect(await why('gh#7', 'https://www.chromatic.com/build?n=1')).toBe('unsupported')
    expect(asked).toEqual([])
  })

  test('a check naming another repository or host is not followed there', () => {
    const named = (url: string, more = {}) => runOf(row(more, { checks: [{ name: 'shots', state: 'success', url }] }), url)
    expect(named(RUN)).toEqual({ id: '500' })
    expect(named('https://github.com/O/R/actions/runs/500')).toEqual({ id: '500' })
    expect(named('https://github.com/evil/r/actions/runs/500')).toEqual({ why: 'host' })
    expect(named('https://evil.example/o/r/actions/runs/500')).toEqual({ why: 'unsupported' })
    expect(named('https://github.com/o/r/runs/77')).toEqual({ why: 'unsupported' })
    expect(named('https://git.example.org/o/r/-/jobs/1', { tracker: 'gitlab', host: 'git.example.org' })).toEqual({ why: 'unsupported' })
  })

  test('a tracker that will not answer, and reading turned off', async () => {
    expect(await make({ run: async () => ({ code: 1, out: '', err: 'HTTP 403' }) }).shots.list('/p', at)).toEqual({ outcome: 'declined', why: 'unreadable' })
    expect(await make({ run: async () => ({ code: 0, out: 'not json', err: '' }) }).shots.list('/p', at)).toEqual({ outcome: 'declined', why: 'unreadable' })
    const off = make({ off: () => true })
    expect(await off.shots.list('/p', at)).toEqual({ outcome: 'declined', why: 'unreadable' })
    expect(off.asked).toEqual([])
  })
})

describe('opening one', () => {
  const open = { ...at, archive: '9', most: ZIP.length }

  test('downloads at most what was agreed, lists its pictures, and hands over each by its number', async () => {
    const { shots, fetched, asked } = make()
    await shots.list('/p', at)
    const got = await shots.open('/p', open)
    expect(trackerShotsOpenResult.parse(got)).toEqual({ outcome: 'opened', pictures: [{ n: 0, label: 'one.png', mime: 'image/png', bytes: 64 }, { n: 1, label: 'two.jpg', mime: 'image/jpeg', bytes: 64 }], clipped: false })
    expect(fetched).toEqual([{ argv: ['gh', 'api', 'repos/o/r/actions/artifacts/9/zip'], limit: ZIP.length }])
    expect(trackerImageResult.parse(await shots.one('/p', { ...at, archive: '9', n: 1 }))).toEqual({ outcome: 'image', mime: 'image/jpeg', base64: Buffer.from(JPG).toString('base64') })
    expect(await shots.one('/p', { ...at, archive: '9', n: 2 })).toEqual({ outcome: 'declined', why: 'unreadable' })
    expect(asked.map((argv) => argv[2])).toEqual([`repos/o/r/actions/runs/500/artifacts?per_page=${LIMITS.TRACKER_SHOT_ARCHIVES}`, 'repos/o/r/actions/artifacts/9'])
    expect(fetched.length).toBe(1)
  })

  test('the real byte count is held to what was agreed, whatever the listing said', async () => {
    const { shots, dir } = make({ bytes: async () => ({ code: null, bytes: new Uint8Array(), err: '', tooBig: true }) })
    expect(await shots.open('/p', open)).toEqual({ outcome: 'declined', why: 'size' })
    expect(existsSync(dir) ? readdirSync(dir, { recursive: true }).filter((one) => String(one).endsWith('.zip')) : []).toEqual([])
  })

  test('one listed larger than what was agreed is not started', async () => {
    const { shots, fetched } = make()
    expect(await shots.open('/p', { ...open, most: 10 })).toEqual({ outcome: 'declined', why: 'size' })
    expect(fetched).toEqual([])
  })

  test('an archive that is not that run’s is not fetched, though the repository has it', async () => {
    const { shots, fetched } = make({ artifacts: [artifact(10, ZIP.length, { workflow_run: { id: 501 } })] })
    expect(await shots.open('/p', { ...open, archive: '10' })).toEqual({ outcome: 'declined', why: 'host' })
    expect(fetched).toEqual([])
  })

  test('kept per commit: opened again, by a host started later too, without a download, and listed as held', async () => {
    const first = make()
    await first.shots.open('/p', open)
    const later = make({ dir: first.dir })
    expect(((await later.shots.open('/p', { ...open, most: 1 })) as { outcome: string }).outcome).toBe('opened')
    expect((await later.shots.one('/p', { ...at, archive: '9', n: 0 })).outcome).toBe('image')
    expect(later.fetched).toEqual([])
    expect(later.asked).toEqual([])
    expect(((await later.shots.list('/p', at)) as { archives: { held: boolean }[] }).archives[0]!.held).toBe(true)
    const moved = make({ dir: first.dir, rows: [row({}, { headSha: 'b'.repeat(40) })] })
    expect((await moved.shots.one('/p', { ...at, archive: '9', n: 0 })).outcome).toBe('declined')
  })

  test('a read the budget or GitHub holds back starts no download', async () => {
    const { shots, fetched } = make({ run: async () => ({ code: 1, out: '', err: 'GitHub asked Kehikot to slow down', held: true }) })
    expect(await shots.open('/p', open)).toEqual({ outcome: 'declined', why: 'unreadable' })
    expect(fetched).toEqual([])
  })

  test('a picture never downloads', async () => {
    const { shots, fetched, asked } = make()
    expect(await shots.one('/p', { ...at, archive: '9', n: 0 })).toEqual({ outcome: 'declined', why: 'unreadable' })
    expect([...fetched, ...asked]).toEqual([])
  })

  test('two presses at once are one download', async () => {
    const { shots, fetched } = make()
    await Promise.all([shots.open('/p', open), shots.open('/p', open)])
    expect(fetched.length).toBe(1)
  })

  test('gone from the tracker: expired; no picture in it: none; no archive at all: unreadable, and none of them kept', async () => {
    const opened = async (bytes: ShotsOptions['bytes']) => {
      const made = make({ bytes })
      const got = (await made.shots.open('/p', open)) as { why?: string }
      return [got.why, ((await made.shots.list('/p', at)) as { archives: { held: boolean }[] }).archives[0]!.held]
    }
    expect(await opened(async () => ({ code: 1, bytes: new Uint8Array(), err: 'gh: Artifact has expired (HTTP 410)' }))).toEqual(['expired', false])
    expect(await opened(async () => ({ code: 1, bytes: new Uint8Array(), err: 'gh: Not Found (HTTP 404)' }))).toEqual(['unreadable', false])
    expect(await opened(async () => ({ code: 0, bytes: zipOf([entry('log.txt', SVG)]), err: '' }))).toEqual(['none', false])
    expect(await opened(async () => ({ code: 0, bytes: PNG, err: '' }))).toEqual(['unreadable', false])
  })

  test('kept under a bound: the one used longest ago goes first, never the one just opened', async () => {
    const { shots, dir } = make({ artifacts: [9, 10, 11].map((id) => artifact(id, ZIP.length)), keepBytes: ZIP.length * 2 })
    const files = () => readdirSync(dir, { recursive: true }).map(String).filter((one) => one.endsWith('.zip')).map((one) => one.split('/').at(-1)).sort()
    const age = (id: string, seconds: number) => {
      const file = readdirSync(dir, { recursive: true }).map(String).find((one) => one.endsWith(`-${id}.zip`))!
      utimesSync(join(dir, file), Date.now() / 1000 - seconds, Date.now() / 1000 - seconds)
    }
    await shots.open('/p', { ...open, archive: '9' })
    await shots.open('/p', { ...open, archive: '10' })
    age('9', 100)
    age('10', 200)
    await shots.open('/p', { ...open, archive: '11' })
    expect(files()).toEqual(['500-11.zip', '500-9.zip'])
  })

  test('nothing but this user reads what is kept, and no name of the archive, the repository or the person is in its path', async () => {
    const { shots, dir } = make()
    await shots.open('/p', open)
    const all = readdirSync(dir, { recursive: true }).map(String)
    expect(all.filter((one) => one.endsWith('.zip')).every((one) => /^[0-9a-f]{16}\/a{40}\/500-9\.zip$/.test(one))).toBe(true)
    expect(statSync(dir).mode & 0o077).toBe(0)
  })
})

describe('the door', () => {
  /* The host's server closes a request that says nothing for `idleTimeout` (30 s); a download may take longer. */
  test('a download, and only that, is let wait past the idle limit of the host’s server', async () => {
    const declined = async () => ({ outcome: 'declined', why: 'none' })
    const db = new Database(':memory:')
    db.run('create table projects (id integer, path text)')
    db.run("insert into projects values (1, '/p')")
    const waited: Request[] = []
    const trackers = { shots: { list: declined, open: declined, one: declined } }
    const desk = callDesk({ db, known: async (id: string) => id === 'kehikot.x', callers: new Set(['kehikot.x']), declared: () => true, trackers, patient: (one: Request) => void waited.push(one) } as unknown as CallRouteDeps)
    const call = async (module: string, method: string, params: unknown) => {
      const request = new Request('http://127.0.0.1/host/call', { method: 'POST', body: JSON.stringify({ module, method, params, project: 1 }) })
      const answer = (await (await desk.route(request, new URL(request.url)))!.json()) as { ok: boolean }
      return [answer.ok, waited.splice(0).includes(request)]
    }
    expect(await call('kehikot.x', 'tracker.shotsOpen', { ...at, archive: '9', most: 5 })).toEqual([true, true])
    expect(await call('kehikot.x', 'tracker.shots', at)).toEqual([true, false])
    expect(await call('kehikot.stranger', 'tracker.shotsOpen', { ...at, archive: '9', most: 5 })).toEqual([false, false])
  })

  const deps = (more: Record<string, unknown> = {}) => ({ knownModule: () => true, root: '/p', ...more }) as never
  test('answers the three through the reading, and only for a module that declared trackers:read', async () => {
    const { shots } = make()
    const door = { trackers: { shots } }
    const asked = async (method: string, params: unknown, more = {}) => answerCall('kehikot.x', method, params, deps({ ...door, ...more }))
    expect(JSON.stringify(await asked('tracker.shots', at))).toContain('"listed"')
    expect(JSON.stringify(await asked('tracker.shotsOpen', { ...at, archive: '9', most: ZIP.length }))).toContain('"opened"')
    expect(JSON.stringify(await asked('tracker.shot', { ...at, archive: '9', n: 0 }))).toContain('image/png')
    expect((await asked('tracker.shots', at, { grants: { may: () => false } })).ok).toBe(false)
    expect((await asked('tracker.shotsOpen', { ...at, archive: '../9', most: 5 })).ok).toBe(false)
    expect(JSON.stringify(await asked('tracker.shots', at, { root: null }))).toContain('"host"')
    expect((await asked('tracker.shots', at, { trackers: null })).ok).toBe(false)
  })
})
