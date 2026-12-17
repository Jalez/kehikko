import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ordinaryWords } from '../server/projects/ordinaryWords.ts'
import { finder, spelledIn, type Wanted } from '../server/projects/publicNames.ts'
import { publicTextDesk, TEXT_MOST, type PublicTextDeps } from '../server/projects/publicTextRoutes.ts'
import type { Runner } from '../server/git/versions.ts'
import { githubSlug, nearbyProjects, remoteIn, type LocalProject } from '../server/projects/nearbyProjects.ts'
import { recordingFetch, recordingSpawn, TrafficRecord } from '../server/base/traffic.ts'

/* Every name here is invented. Never put a real project's name in this file. */

const names = (line: string, name: string, ordinary = false) => finder({ name, ordinary } satisfies Wanted)(line, spelledIn(line))

describe('which lines name a project', () => {
  test('a distinctive name is found anywhere, as a whole word', () => {
    for (const line of ['seen in quill-harbor today', 'quill-harbor', '(quill-harbor)', "quill-harbor's tests", '~/x/quill-harbor/src', 'In Quill-Harbor.']) expect(names(line, 'quill-harbor'), line).toBe(true)
    for (const line of ['quill-harbors', 'my-quill-harbor', 'quill-harbor-tools', 'quill harbor', 'quill_harbor']) expect(names(line, 'quill-harbor'), line).toBe(false)
  })

  test('capitals, digits, underscores and spaces make a name distinctive', () => {
    expect(names('as MERIDIAN-X does', 'MERIDIAN-X')).toBe(true)
    expect(names('as tarn2 does', 'tarn2')).toBe(true)
    expect(names('as fen_mill does', 'fen_mill')).toBe(true)
    expect(names('the Copper lantern page', 'Copper lantern')).toBe(true)
  })

  test('where only capitals set it apart, they are part of the name in a sentence', () => {
    expect(names('built for Zembro', 'Zembro')).toBe(true)
    expect(names('a zembro', 'Zembro')).toBe(false)
  })

  test('a plain word is found in a path, in backticks and in a table’s cell, and not in a sentence', () => {
    for (const line of ['~/Work/lantern', '/srv/lantern/src', '../lantern/a.ts', 'https://github.com/acme/lantern.git', 'git@github.com:acme/lantern.git', 'C:\\work\\lantern', 'ran it in `lantern`', '| lantern | 3 |', '| **lantern** | 3 |', '| lantern (npm) | 3 |']) expect(names(line, 'lantern'), line).toBe(true)
    for (const line of ['a lantern in the dark', 'lantern', 'either/or lantern', '| the lantern went out | 3 |', '`light the lantern`']) expect(names(line, 'lantern'), line).toBe(false)
  })

  test('a path inside the repository names no project', () => {
    expect(names("import { a } from './tests/a.ts'", 'tests')).toBe(false)
    expect(names('tests/a.ts fails', 'tests')).toBe(false)
  })

  test('an ordinary word with a capital is plain', () => {
    expect(names('The Window opens', 'Window', true)).toBe(false)
    expect(names('| Window | 3 |', 'Window', true)).toBe(true)
    expect(names('| window | 3 |', 'Window', true)).toBe(false)
  })
})

test('a word is ordinary when the dictionary has it; with no dictionary none is', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'words-'))
  writeFileSync(join(dir, 'words'), 'Aardvark\nwindow\n')
  expect([...(await ordinaryWords(['Window', 'Zembro'], join(dir, 'words')))]).toEqual(['window'])
  expect((await ordinaryWords(['Window'], join(dir, 'none'))).size).toBe(0)
  rmSync(dir, { recursive: true })
})

describe('the projects on this computer', () => {
  let dir = ''
  afterEach(() => rmSync(dir, { recursive: true, force: true }))
  const repo = (folder: string, url?: string) => {
    mkdirSync(join(dir, folder, '.git'), { recursive: true })
    writeFileSync(join(dir, folder, '.git', 'config'), url ? `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${url}\n` : '')
  }

  test('the known ones and the repositories beside them, by folder, name and remote', async () => {
    dir = mkdtempSync(join(tmpdir(), 'nearby-'))
    repo('work/harbor', 'git@github.com:Acme/quill-harbor.git')
    repo('work/lantern')
    mkdirSync(join(dir, 'work/plain-folder'), { recursive: true })
    mkdirSync(join(dir, 'work/copy'), { recursive: true })
    writeFileSync(join(dir, 'work/copy/.git'), `gitdir: ${join(dir, 'work/harbor')}/.git/worktrees/copy\n`)
    repo('elsewhere/tarn')
    repo('work/clients/acme/fen-mill')
    repo('work/lantern/vendored')
    repo('work/copies.noindex/fen-copy')
    repo('work/a/b/c/too-deep')
    const found = await nearbyProjects([{ path: join(dir, 'work/harbor'), name: 'The harbor' }, { path: join(dir, 'projects/fen'), name: 'fen' }], '/nowhere')
    expect(found).toEqual([
      { names: ['harbor', 'The harbor', 'quill-harbor'], repo: 'acme/quill-harbor' },
      { names: ['fen'], repo: null },
      { names: ['fen-mill'], repo: null },
      { names: ['lantern'], repo: null },
    ])
  })

  test('the folder a known project is grouped in, and not the one everything is in', async () => {
    dir = mkdtempSync(join(tmpdir(), 'nearby-'))
    repo('all/Projects/fen_clients/site')
    repo('all/Projects/tarn')
    const known = ['all/Projects/fen_clients/site', 'all/Projects/tarn'].map((one) => ({ path: join(dir, one), name: one.split('/').at(-1)! }))
    expect((await nearbyProjects(known, '/nowhere')).map((one) => one.names)).toEqual([['site'], ['tarn'], ['fen_clients']])
    /* Straight in the home folder: where a person keeps their work, whatever they call it. */
    expect((await nearbyProjects([known[0]!], join(dir, 'all/Projects'))).map((one) => one.names)).toEqual([['site']])
  })

  test('a known worktree has its repository’s remote', async () => {
    dir = mkdtempSync(join(tmpdir(), 'nearby-'))
    repo('work/harbor', 'https://github.com/acme/harbor')
    mkdirSync(join(dir, 'copies.noindex/copy'), { recursive: true })
    writeFileSync(join(dir, 'copies.noindex/copy/.git'), `gitdir: ${join(dir, 'work/harbor')}/.git/worktrees/copy\n`)
    expect(await nearbyProjects([{ path: join(dir, 'copies.noindex/copy'), name: 'copy' }], '/nowhere')).toEqual([{ names: ['copy', 'harbor'], repo: 'acme/harbor' }])
  })

  test('folders of home that macOS asks the person about are not looked in', async () => {
    dir = mkdtempSync(join(tmpdir(), 'nearby-'))
    repo('home/tarn')
    repo('home/Documents')
    expect((await nearbyProjects([{ path: join(dir, 'home/tarn'), name: 'tarn' }], join(dir, 'home'))).map((one) => one.names)).toEqual([['tarn']])
    expect(await nearbyProjects([{ path: join(dir, 'home/tarn'), name: 'tarn' }], '/nowhere')).toHaveLength(2)
  })

  test('a remote’s spelling', () => {
    expect(remoteIn('[remote "up"]\n url = a\n[remote "origin"]\n url = b\n[branch "x"]\n url = c')).toBe('b')
    for (const url of ['https://github.com/Acme/Harbor.git', 'git@github.com:acme/harbor', 'git@github.com-work:acme/harbor.git', 'ssh://git@github.com/acme/harbor.git', 'https://token@github.com/acme/harbor/']) expect(githubSlug(url), url).toBe('acme/harbor')
    for (const url of ['https://gitlab.com/acme/harbor.git', 'https://notgithub.com/acme/harbor', '/srv/git/harbor.git']) expect(githubSlug(url), url).toBeNull()
  })
})

describe('POST /host/public-text', () => {
  const project = (name: string, repo: string | null = null): LocalProject => ({ names: [name], repo })
  const HERE = [project('quill-harbor', 'acme/quill-harbor'), project('MERIDIAN-X'), project('lantern'), project('open-tarn', 'acme/open-tarn'), project('our-app', 'acme/our-app')]
  const PUBLIC = ['acme/open-tarn', 'acme/our-app']
  const silent: Runner = async () => ({ ok: false, why: 'gh api took longer than 3s and was stopped' })
  const set = (projects: LocalProject[] = HERE, run?: Runner, more: Partial<PublicTextDeps> = {}) => {
    const asked: string[] = []
    const gh: Runner = async (argv) => {
      const slug = argv[2]!.replace('repos/', '')
      asked.push(slug)
      return { ok: true, out: PUBLIC.includes(slug) ? 'public' : 'private' }
    }
    const desk = publicTextDesk({ projects: async () => projects, run: run ?? gh, ordinary: async () => new Set(), openPage: async () => false, ...more })
    const ask = async (body: unknown) => {
      const request = new Request('http://127.0.0.1/host/public-text', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) })
      const answer = (await desk.route(request, new URL(request.url)))!
      return { status: answer.status, text: await answer.text() }
    }
    const named = async (text: string, target: string | null = 'acme/our-app') => (JSON.parse((await ask({ target, fields: [{ field: 'the description', text }] })).text) as { named: unknown }).named
    return { ask, named, asked }
  }

  test('a description like the one that leaked is refused by its lines, and the answer repeats no name', async () => {
    /* The shape of a description that was posted: an account of a check, naming three projects Kehikot had never opened. */
    const text = ['## Checked', '', 'Opened on three projects of this computer.', '', '| Project | Files | Time |', '| --- | --- | --- |', '| quill-harbor | 812 | 0.4 s |', '| lantern (npm) | 96 | 0.1 s |', '', 'MERIDIAN-X has no repository, and it opened too.'].join('\n')
    const { status, text: said } = await set().ask({ target: 'acme/our-app', fields: [{ field: 'the title', text: 'feat: opens faster' }, { field: 'the description', text }] })
    expect(status).toBe(200)
    expect(JSON.parse(said)).toEqual({ ok: true, named: [7, 8, 10].map((line) => ({ field: 'the description', line })) })
    for (const name of ['quill-harbor', 'MERIDIAN-X', 'lantern']) expect(said).not.toContain(name)
  })

  test('the repository it goes to and public projects may be named', async () => {
    expect(await set().named('our-app works with open-tarn and acme/open-tarn')).toEqual([])
    expect(await set().named('quill-harbor itself', 'acme/quill-harbor')).toEqual([])
  })

  test('a name is free when a public project has it too', async () => {
    expect(await set([project('Open-Tarn'), ...HERE]).named('open-tarn')).toEqual([])
  })

  test('a private repository may be told anything; an unknown one is taken as public', async () => {
    expect(await set().named('MERIDIAN-X', 'acme/closed')).toEqual([])
    expect(await set().named('MERIDIAN-X', null)).toHaveLength(1)
  })

  test('when GitHub does not say, a project is private and the target public', async () => {
    const { named } = set(HERE, async () => ({ ok: false, why: 'offline' }))
    expect(await named('open-tarn')).toHaveLength(1)
    expect(await named('MERIDIAN-X', 'acme/closed')).toHaveLength(1)
  })

  test('gh does not answer: a public repository is known by its public page, whatever the text goes to', async () => {
    const pages: string[] = []
    const openPage = async (slug: string) => (pages.push(slug), PUBLIC.includes(slug))
    const { named } = set(HERE, silent, { openPage })
    for (const target of ['acme/our-app', 'acme/elsewhere', null]) expect(await named('Part of acme/open-tarn#801.', target), String(target)).toEqual([])
    /* A page nobody can open proves nothing: a private project is still named, and no target is taken as private. */
    expect(await named('quill-harbor', 'acme/closed')).toHaveLength(1)
    expect(pages.filter((slug) => slug === 'acme/open-tarn')).toHaveLength(1)
  })

  test('gh answers: no page is asked for', async () => {
    const pages: string[] = []
    const { named } = set(HERE, undefined, { openPage: async (slug) => (pages.push(slug), true) })
    expect(await named('open-tarn')).toEqual([])
    expect(await named('quill-harbor')).toHaveLength(1)
    expect(pages).toEqual([])
  })

  test('an answer once had is used, however old, while GitHub says nothing', async () => {
    let at = 0
    let answers = true
    const gh: Runner = async (argv, options) => (answers ? { ok: true, out: PUBLIC.includes(argv[2]!.replace('repos/', '')) ? 'public' : 'private' } : silent(argv, options))
    const { named } = set(HERE, gh, { now: () => at })
    expect(await named('open-tarn')).toEqual([])
    at += 60 * 60_000
    answers = false
    expect(await named('open-tarn')).toEqual([])
  })

  test('GitHub is asked only about what was named, and once', async () => {
    const { named, asked } = set()
    await named('nothing here')
    expect(asked).toEqual([])
    await named('open-tarn')
    await named('open-tarn')
    expect(asked).toEqual(['acme/open-tarn'])
  })

  test('a lookup is not in the traffic record, so no name reaches Monitor', async () => {
    const record = new TrafficRecord()
    const recorded = recordingSpawn(record, { spawn: ((..._: unknown[]) => ({ pid: 1, exited: Promise.resolve(0) })) as never, spawnSync: Bun.spawnSync })
    const run: Runner = async (argv) => {
      await recorded.spawn([...argv]).exited
      return { ok: true, out: 'public' }
    }
    await run(['gh', 'api', 'repos/acme/elsewhere'])
    await Bun.sleep(0)
    expect(record.read(0, 10).calls).toHaveLength(1)
    await set(HERE, run).named('open-tarn')
    await Bun.sleep(0)
    expect(record.read(0, 10).calls).toHaveLength(1)
  })

  test('nor is a look at the public page', async () => {
    const record = new TrafficRecord()
    const recorded = recordingFetch(record, (async () => new Response(null)) as unknown as typeof fetch)
    const openPage = async (slug: string) => (await recorded(`https://github.com/${slug}`, { method: 'HEAD' })).ok
    await openPage('acme/elsewhere')
    expect(record.read(0, 10).calls).toHaveLength(1)
    expect(await set(HERE, silent, { openPage }).named('open-tarn')).toEqual([])
    expect(record.read(0, 10).calls).toHaveLength(1)
  })

  test('a call that is not one is refused without quoting it', async () => {
    const { ask } = set()
    for (const body of ['MERIDIAN-X {', {}, { fields: 'MERIDIAN-X' }, { target: 'MERIDIAN-X', fields: [] }, { target: null, fields: [{ field: 'x' }] }]) {
      const { status, text } = await ask(body)
      expect(status).toBe(400)
      expect(text).not.toContain('MERIDIAN-X')
    }
    expect((await ask({ target: null, fields: [{ field: 'a', text: 'x'.repeat(TEXT_MOST + 1) }] })).status).toBe(413)
  })

  test('a reading that fails says so and not why', async () => {
    const desk = publicTextDesk({ projects: () => Promise.reject(new Error('/srv/MERIDIAN-X')), run: async () => ({ ok: false, why: '' }) })
    const request = new Request('http://127.0.0.1/host/public-text', { method: 'POST', body: JSON.stringify({ target: null, fields: [{ field: 'a', text: 'b' }] }) })
    const answer = (await desk.route(request, new URL(request.url)))!
    expect(answer.status).toBe(503)
    expect(await answer.text()).not.toContain('MERIDIAN-X')
  })
})
