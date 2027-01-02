/**
 * `features/security.feature`: who the app answers. Every request here is a real one to a real host, sent as the caller
 * would send it: a program with or without the launch secret, another site, a module's page, the person's own page.
 */
import { Database } from 'bun:sqlite'
import { expect, spyOn } from 'bun:test'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { WELL_KNOWN, PRESS_PASS_PATH, SETTINGS_PASS_PATH } from 'kehikot-module-protocol'
import { SECRET_REFUSAL } from 'kehikot-module-protocol/serve'
import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'

import { Inbox } from '../../server/inbox/inbox.ts'
import { ModuleBook } from '../../server/modules/moduleBook.ts'
import { hold } from '../../src/shared/grants.ts'
import { frameOriginFor } from '../../src/shared/moduleAddress.ts'
import { JSON_HEADERS } from '../harness/screens.ts'
import type { Kehikot } from '../harness/world.ts'

/** What the suite's `fetch` reads as "send this as a stranger would": nothing of the launch is added (`dev/launched.mjs`). */
const UNLAUNCHED = { 'x-test-unlaunched': '1' }
const MCP_LIST = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
const MCP_HEADERS = { ...JSON_HEADERS, accept: 'application/json, text/event-stream' }

interface Said {
  status: number
  body: Record<string, unknown>
}

async function said(response: Response): Promise<Said> {
  const text = await response.text()
  let body: Record<string, unknown>
  try {
    body = JSON.parse(text) as Record<string, unknown>
  } catch {
    body = { text }
  }
  return { status: response.status, body }
}

const kept = (w: Kehikot, name: string) => w.kept.get(name) as Said
const words = (one: Said) => String(one.body.why ?? one.body.error ?? one.body.text ?? JSON.stringify(one.body))

/** The callers that are not the person's page, each as it sends a change: another site, a module's page, a program. */
const STRANGERS = (w: Kehikot) => ({
  'another site': { origin: 'https://example.org' },
  'a module’s page': { origin: frameOriginFor('kehikot.alpha', w.host.port)! },
  'a program on this machine, with the launch secret': {},
})

/* The launch secret (UC-SEC-1). */
const launchSteps = defineSteps<Kehikot>((define) => {
  define('my page asks where to open module frames', async (w) => {
    w.kept.set('addresses', await said(await w.host.fetch('/host/module-addresses')))
  })
  define('frames keep their own ports and programs keep their stable addresses', (w) => {
    const addresses = kept(w, 'addresses')
    expect(addresses.status).toBe(200)
    expect(addresses.body).toMatchObject({ on: true, frames: false })
    expect(addresses.body.check).toBeUndefined()
  })
  define('the app holds every caller to its launch', async (w) => {
    w.host.holdsTheLaunch = true
    await w.host.restart()
  })
  define('a program without the launch secret asks the app’s door for its tools', async (w) => {
    w.kept.set('door', await said(await w.host.fetch('/mcp', { method: 'POST', headers: { ...MCP_HEADERS, ...UNLAUNCHED }, body: MCP_LIST })))
  })
  define('it is refused, and told how to reconnect', (w) => {
    const door = kept(w, 'door')
    expect(door.status, words(door)).toBe(401)
    expect(door.body.refused).toBe('secret')
    expect(words(door)).toMatch(/reconnect|key|secret/i)
  })
  define('it cannot read my projects either', async (w) => {
    const read = await said(await w.host.fetch('/host/projects', { headers: UNLAUNCHED }))
    expect(read.status, words(read)).toBe(401)
    expect(JSON.stringify(read.body)).not.toContain(w.host.project)
  })
  define('it cannot change anything, though it says it is my page', async (w) => {
    const write = await said(await w.host.fetch('/host/settings', { method: 'POST', headers: { ...JSON_HEADERS, ...UNLAUNCHED, origin: w.host.pageOrigin }, body: '{}' }))
    expect(write.status, words(write)).toBe(401)
  })
  define('the same program carries the launch secret', async (w) => {
    w.kept.set('door', await said(await w.host.fetch('/mcp', { method: 'POST', headers: MCP_HEADERS, body: MCP_LIST })))
    w.kept.set('projects', await said(await w.host.fetch('/host/projects')))
  })
  define('the door answers it, and so does the list of my projects', (w) => {
    expect(kept(w, 'door').status, words(kept(w, 'door'))).toBe(200)
    expect(JSON.stringify(kept(w, 'door').body)).toContain('read_canvas')
    expect(kept(w, 'projects').status).toBe(200)
    expect(JSON.stringify(kept(w, 'projects').body)).toContain(w.host.project)
  })
  define('anyone may still ask whether the app is up', async (w) => {
    expect((await w.host.fetch('/host/health', { headers: UNLAUNCHED })).status).toBe(200)
  })
})

/*
 * A module's server asking whether a person's pass is the person's (UC-SEC-1): `hostVouches` and `vouchPressPass` carry
 * the key since protocol 2.205.1, so these reads are held to it like every other.
 */
const PASS = 'p'.repeat(32)
const passPath = (kind: string) =>
  kind === 'settings' ? `${SETTINGS_PASS_PATH}?pass=${PASS}&module=kehikot.alpha&key=colour` : `${PRESS_PASS_PATH}?pass=${PASS}`
const passSteps = defineSteps<Kehikot>((define) => {
  define('a program without the launch secret asks the app whether a {word} pass is mine', async (w, kind) => {
    w.kept.set('kind', String(kind))
    w.kept.set('pass', await said(await w.host.fetch(passPath(String(kind)), { headers: UNLAUNCHED })))
  })
  define('it is refused for want of the launch key', (w) => {
    const pass = kept(w, 'pass')
    expect(pass.status, words(pass)).toBe(401)
    expect(pass.body.refused, words(pass)).toBe('secret')
    expect(words(pass)).toBe(SECRET_REFUSAL)
  })
  define('the same program asks it with the launch secret', async (w) => {
    w.kept.set('pass', await said(await w.host.fetch(passPath(String(w.kept.get('kind'))))))
  })
  define('the app answers that the invented pass proves nothing', (w) => {
    const pass = kept(w, 'pass')
    expect(pass.status, words(pass)).toBe(200)
    expect(pass.body.person, words(pass)).toBe(false)
  })
})

/* A module whose server calls without the launch secret (UC-SEC-1): refused without an Inbox warning (`unkeyed.ts`). */
const OLD = 'kehikot.gamma'
const unkeyedSteps = defineSteps<Kehikot>((define) => {
  define('my Inbox holds a launch warning from an older host', async (w) => {
    const project = await w.person.project()
    using db = new Database(join(w.host.root, 'frame.sqlite'))
    const inbox = new Inbox(db)
    inbox.report(project.id, 'kehikko.launch', 'Kehikot', [{
      id: 'unkeyed-modules', state: 'attention', label: 'Gamma cannot reach Kehikot. Update it.',
    }], { origin: 'host' })
    expect(inbox.openIn('kehikko.launch', 'unkeyed-modules')).toEqual([project.id])
  })
  define('I restart with the current host', async (w) => {
    await w.host.restart()
  })
  define('a module whose server calls without the launch secret', async (w) => {
    await w.host.addModule(OLD, 'Gamma', { STANDIN_NOTICES: '1', KEHIKOT_LAUNCH_SECRET: '' })
    await w.person.modules()
  })
  define('its server asks the app something', async (w) => {
    const response = await fetch(`${w.host.originOf(OLD)}/standin/ask`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ method: 'messages.withdraw', params: { token: 'no-such-session', ids: [1] } }) })
    w.kept.set('gamma', (await response.json()) as Record<string, unknown>)
  })
  define('it is refused, and told it carried no launch key', (w) => {
    const answer = w.kept.get('gamma') as { ok: boolean; why?: string }
    expect(answer.ok, JSON.stringify(answer)).toBe(false)
    expect(String(answer.why), JSON.stringify(answer)).toContain('launch key')
  })
  define('my Inbox has no launch warning', async (w) => {
    const items = await w.person.inbox().items()
    expect(items.some((item) => item.module === 'kehikko.launch' && item.id === 'unkeyed-modules')).toBe(false)
  })
  define('it is started again by the app, with the launch secret', async (w) => {
    await w.host.stopModule(OLD)
    await w.host.addModule(OLD, 'Gamma', { STANDIN_NOTICES: '1' })
  })
  define('it is let past the launch', (w) => {
    const answer = w.kept.get('gamma') as { ok: boolean; why?: string }
    /* Past the launch: whatever the host says of a session it does not hold, it is not a refusal for want of the key. */
    expect(String(answer.why ?? ''), JSON.stringify(answer)).not.toContain('launch key')
  })
})

/* What only the person's page may change (UC-SEC-2), and what a module declared (UC-SEC-3). */
const pageSteps = defineSteps<Kehikot>((define) => {
  define('another site, a module’s page and a program each send a change to {word}', async (w, said_) => {
    const path = String(said_)
    const answers: Record<string, Said> = {}
    for (const [who, headers] of Object.entries(STRANGERS(w))) answers[who] = await said(await w.host.fetch(path, { method: 'POST', headers: { ...JSON_HEADERS, ...headers }, body: '{}' }))
    w.kept.set('strangers', answers)
  })
  define('each is refused, and told nothing was done', (w) => {
    for (const [who, answer] of Object.entries(w.kept.get('strangers') as Record<string, Said>)) {
      expect([who, answer.status], words(answer)).toEqual([who, 403])
      expect(words(answer)).toContain('Nothing was done')
    }
  })
  define('my page sends the same change to {word}', async (w, said_) => {
    const path = String(said_)
    w.kept.set('page', await said(await w.host.fetch(path, { method: 'POST', headers: { ...JSON_HEADERS, origin: w.host.pageOrigin }, body: '{}' })))
  })
  define('it is not refused as coming from somewhere else', (w) => {
    const page = kept(w, 'page')
    expect([401, 403, 415], words(page)).not.toContain(page.status)
  })
})

const concurrentGrantSteps = defineSteps<Kehikot>((define) => {
  define('two grant checks retry together after Alpha’s manifest was unavailable', async (w) => {
    const id = 'kehikot.alpha'
    const book = new ModuleBook()
    book.lastDeclared.set(id, [])
    const manifest = await (await fetch(w.host.originOf(id) + WELL_KNOWN)).text()
    let reads = 0
    const server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: () => (++reads === 1 ? new Response(null, { status: 503 }) : new Response(manifest)),
    })
    const previous = process.env.KEHIKOT_MODULES_DIR
    const registry = join(w.host.root, 'stale-registry')
    const start = Date.now()
    const clock = spyOn(Date, 'now').mockReturnValue(start)
    try {
      mkdirSync(registry)
      writeFileSync(join(registry, id + '.json'), JSON.stringify({ url: server.url.origin }))
      process.env.KEHIKOT_MODULES_DIR = registry
      expect(await book.reread(id)).toBe(false)
      expect(reads).toBe(1)
      expect(book.declared(id, 'agents:message')).toBe(false)
      clock.mockReturnValue(start + 5000)
      const check = async (method: string) => {
        const judge = () => hold(method, (capability) => book.declared(id, capability))
        expect(judge().held).toBe(true)
        const changed = await book.reread(id)
        return { changed, held: judge().held }
      }
      const checks = await Promise.all([check('messages.send'), check('traffic.read')])
      expect(checks.map((one) => one.changed)).toEqual([true, true])
      w.kept.set('held', checks.map((one) => one.held))
      expect(await book.reread(id)).toBe(false)
      expect(reads).toBe(2)
    } finally {
      clock.mockRestore()
      if (previous === undefined) delete process.env.KEHIKOT_MODULES_DIR
      else process.env.KEHIKOT_MODULES_DIR = previous
      server.stop(true)
    }
  })
  define('Alpha can send messages but still cannot read traffic', (w) => {
    expect(w.kept.get('held')).toEqual([false, true])
  })
})

const grantSteps = defineSteps<Kehikot>((define) => {
  define('a module that declared only that it sends messages', (w) => w.host.addModule('kehikot.alpha', 'Alpha', { STANDIN_NOTICES: '1' }))
  define('a module that declared that it reads the app’s traffic', (w) => w.host.addModule('kehikot.beta', 'Beta', { STANDIN_NOTICES: '1', STANDIN_TRAFFIC: w.host.api }))
  define('{word}’s server asks the app for its record of traffic', async (w, said_) => {
    const name = String(said_)
    const origin = w.host.originOf(`kehikot.${name.toLowerCase()}`)
    const response = await fetch(`${origin}/standin/ask`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ method: 'traffic.read', params: {} }) })
    w.kept.set(name, (await response.json()) as Record<string, unknown>)
  })
  define('{word} is refused, and told its manifest does not ask for it', (w, said_) => {
    const name = String(said_)
    const answer = w.kept.get(name) as { ok: boolean; reason?: string; error?: string }
    expect(answer.ok, JSON.stringify(answer)).toBe(false)
    expect(JSON.stringify(answer)).toContain('traffic:read')
  })
  define('{word} is answered', (w, said_) => {
    const name = String(said_)
    const answer = w.kept.get(name) as { ok: boolean }
    expect(answer.ok, JSON.stringify(answer)).toBe(true)
  })
})

/* Nothing reaches out of where it may (UC-SEC-4). */
const fenceSteps = defineSteps<Kehikot>((define) => {
  define('a folder outside my home and my projects, reached through {word}', (w, said_) => {
    const how = String(said_)
    const home = join(w.host.root, 'home')
    mkdirSync(join(w.host.root, 'elsewhere'), { recursive: true })
    writeFileSync(join(w.host.root, 'elsewhere', 'secret.txt'), 'not yours\n')
    const paths: Record<string, string> = {
      'its-own-path': join(w.host.root, 'elsewhere'),
      'dots': join(home, '..', 'elsewhere'),
      'a-link': join(home, 'out'),
      'a-sibling-named-alike': join(w.host.root, 'home-old'),
    }
    if (how === 'a-link') symlinkSync(join(w.host.root, 'elsewhere'), join(home, 'out'))
    if (how === 'a-sibling-named-alike') mkdirSync(join(w.host.root, 'home-old'), { recursive: true })
    w.kept.set('folder', paths[how])
  })
  define('my page asks to list that folder', async (w) => {
    w.kept.set('listed', await said(await w.host.fetch(`/host/folders?path=${encodeURIComponent(w.kept.get('folder') as string)}`, { headers: { origin: w.host.pageOrigin } })))
  })
  define('it is refused, and nothing in it is named', (w) => {
    const listed = kept(w, 'listed')
    expect([403, 404], words(listed)).toContain(listed.status)
    expect(JSON.stringify(listed.body)).not.toContain('secret.txt')
  })
  define('my page asks to list my home', async (w) => {
    w.kept.set('listed', await said(await w.host.fetch(`/host/folders?path=${encodeURIComponent(join(w.host.root, 'home'))}`, { headers: { origin: w.host.pageOrigin } })))
  })
  define('it is listed', (w) => {
    expect(kept(w, 'listed').status, words(kept(w, 'listed'))).toBe(200)
  })
})

/* A release, and the app's own name (UC-SEC-4); a module's address (UC-SEC-5). */
const nameSteps = defineSteps<Kehikot>((define) => {
  define('my page asks for the release notes of {string} at {string}', async (w, repo_, tag_) => {
    const [repo, tag] = [String(repo_), String(tag_)]
    w.kept.set('notes', await said(await w.host.fetch(`/host/release-notes?repo=${encodeURIComponent(repo)}&tag=${encodeURIComponent(tag)}`, { headers: { origin: w.host.pageOrigin } })))
  })
  define('it is refused before anything is asked of GitHub', (w) => {
    const notes = kept(w, 'notes')
    expect([400, 403], words(notes)).toContain(notes.status)
  })

  define('my page reports an Inbox list for the module {string}', async (w, said_) => {
    const module = String(said_)
    const project = await w.person.project()
    const items = [{ id: 'offer', state: 'attention', label: 'Install this', priority: 'normal' }]
    w.kept.set('report', await said(await w.host.fetch('/host/inbox/report', { method: 'POST', headers: { ...JSON_HEADERS, origin: w.host.pageOrigin }, body: JSON.stringify({ project: project.id, module, name: 'Kehikot', origin: 'host', host: true, items }) })))
  })
  define('the list is refused as the app’s own', (w) => {
    const report = kept(w, 'report')
    expect(report.status, words(report)).toBe(403)
    expect(words(report)).toContain('is refused')
  })
  define('the Inbox holds nothing said in the app’s name', async (w) => {
    expect(JSON.stringify(await w.person.inbox().items())).not.toContain('Install this')
  })

  /* A module's address reaches only that module (UC-SEC-5). */
  define('Alpha is registered where another module, Beta, answers', async (w) => {
    await w.host.addModule('kehikot.beta', 'Beta')
    writeFileSync(join(w.host.root, 'modules', 'kehikot.alpha.json'), JSON.stringify({ url: w.host.originOf('kehikot.beta'), keep: true }))
  })
  define('a program calls Alpha’s door through the app', async (w) => {
    /* Not `host.fetch`, which counts any 5xx as a fault behind the scenario: a 502 is the refusal itself here. */
    w.kept.set('alpha', await said(await fetch(`${w.host.api}/m/kehikot.alpha/mcp`, { method: 'POST', headers: MCP_HEADERS, body: MCP_LIST })))
  })
  define('it is told something else answers there, and nothing is sent', (w) => {
    const alpha = kept(w, 'alpha')
    expect(alpha.status, words(alpha)).toBe(502)
    expect(JSON.stringify(alpha.body)).toContain('Something else is answering')
  })
  define('a program calls Beta’s door through the app', async (w) => {
    w.kept.set('beta', await said(await w.host.fetch('/m/kehikot.beta/healthz', { headers: JSON_HEADERS })))
  })
  define('Beta is reached', (w) => {
    expect(kept(w, 'beta').status, words(kept(w, 'beta'))).toBe(200)
  })
})

export const securitySteps = [...launchSteps, ...passSteps, ...unkeyedSteps, ...pageSteps, ...grantSteps, ...concurrentGrantSteps, ...fenceSteps, ...nameSteps]
