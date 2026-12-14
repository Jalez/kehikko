import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { FRAME_PARAM } from 'kehikot-module-protocol'
import { frameCode, frameCodes, mintLaunchSecret, sessionCookie } from 'kehikot-module-protocol/serve'

import { codedFrame } from '../src/shared/moduleAddress.ts'
import { FRAME_CODE_PATH, freshFrameCode } from '../src/host/frameCode.ts'
import { own, PAGE_ONLY, refusal } from '../server/guard.ts'
import { NONCE_HEADER, PageNonces } from '../server/base/launchSecret.ts'
import { MODULE_ROUTES, moduleDesk, type ModuleRouteDeps } from '../server/modules/moduleRoutes.ts'

/* Protocol 2.151.0: a frame on its stable address (`<label>.kehikot.localhost`) is another host name than
   the page, so the page's session cookie never reaches it. The page asks the host for a fresh frame code
   (`POST /host/frame-code`) each time it opens or reloads a frame, and opens it with that code. */

const ROOT = join(import.meta.dir, '..')
const SECRET = mintLaunchSecret()

describe('a frame opened with its code', () => {
  test('the code rides on the frame address, beside what the address already asks', () => {
    const code = frameCode(SECRET, 'kehikot.notes')
    const opened = new URL(codedFrame('http://notes.kehikot.localhost:4170/app?kehikot-theme=dark', code))
    expect(opened.searchParams.get(FRAME_PARAM)).toBe(code)
    expect(opened.searchParams.get('kehikot-theme')).toBe('dark')
    expect(opened.origin).toBe('http://notes.kehikot.localhost:4170')
  })

  test('the module admits the code the host made for it, once; another module never', () => {
    const code = frameCode(SECRET, 'kehikot.notes')
    const opened = new URL(codedFrame('http://notes.kehikot.localhost:4170/app', code)).searchParams.get(FRAME_PARAM)
    expect(frameCodes(SECRET, 'kehikot.other').admit(opened)).toBe(false)
    const notes = frameCodes(SECRET, 'kehikot.notes')
    expect(notes.admit(opened)).toBe(true)
    expect(notes.admit(opened)).toBe(false)
  })

  test('a reload takes the latest code over the used one', () => {
    const used = frameCode(SECRET, 'kehikot.notes')
    const latest = frameCode(SECRET, 'kehikot.notes')
    const again = new URL(codedFrame(codedFrame('http://notes.kehikot.localhost:4170/app', used), latest))
    expect(again.searchParams.getAll(FRAME_PARAM)).toEqual([latest])
  })

  test('no code, or something that is not one, leaves the address as it is (an older host)', () => {
    const address = 'http://127.0.0.1:20100/app'
    expect(codedFrame(address, undefined)).toBe(address)
    expect(codedFrame(address, null)).toBe(address)
    expect(codedFrame(address, '<script>')).toBe(address)
    expect(codedFrame(address, 'a b.1.c')).toBe(address)
    expect(codedFrame('not an address', frameCode(SECRET, 'kehikot.notes'))).toBe('not an address')
  })
})

describe('POST /host/frame-code: a fresh code per frame, for the page alone', () => {
  const PORT = 4180
  const PAGE = 'http://127.0.0.1:4181'
  const nonces = new PageNonces()
  const NONCE = nonces.mint()
  const ask = (headers: Record<string, string>) =>
    refusal(
      { method: 'POST', pathname: FRAME_CODE_PATH, headers: new Headers({ host: `127.0.0.1:${PORT}`, 'content-type': 'application/json', ...headers }) },
      own({}, PORT, [PAGE]),
      { secret: SECRET, nonces },
    )
  const COOKIE = sessionCookie(SECRET).split(';')[0]!

  test('the page’s alone, and held to its session cookie and nonce', () => {
    expect(MODULE_ROUTES.frameCode).toEqual({ method: 'POST', path: FRAME_CODE_PATH, pageOnly: true })
    expect(PAGE_ONLY).toContain(FRAME_CODE_PATH)
    /* A program, even one with the bearer, is not the page. */
    expect(ask({ authorization: `Bearer ${SECRET}` })).not.toBeNull()
    expect(ask({ origin: PAGE })?.status).toBe(401)
    expect(ask({ origin: PAGE, cookie: COOKIE })?.refused).toBe('nonce')
    expect(ask({ origin: PAGE, cookie: COOKIE, [NONCE_HEADER]: NONCE })).toBeNull()
  })

  test('answers a code for the module named; refuses a request naming none', async () => {
    const asked: string[] = []
    const desk = moduleDesk({
      frameCode: (id: string) => (asked.push(id), frameCode(SECRET, id)),
    } as unknown as ModuleRouteDeps<{ presences: [] }>)
    const post = (body: unknown) =>
      desk.route(new Request(`http://127.0.0.1:${PORT}${FRAME_CODE_PATH}`, { method: 'POST', body: JSON.stringify(body) }), new URL(`http://127.0.0.1:${PORT}${FRAME_CODE_PATH}`))
    const answer = (await post({ module: 'kehikot.notes' }))!
    const { code } = (await answer.json()) as { code: string }
    expect(asked).toEqual(['kehikot.notes'])
    expect(frameCodes(SECRET, 'kehikot.notes').admit(code)).toBe(true)
    expect((await post({}))!.status).toBe(400)
  })

  test('the page’s helper sends the module and hands back the code; anything else is no code', async () => {
    const seen: { url: string; init: RequestInit }[] = []
    const code = frameCode(SECRET, 'kehikot.notes')
    const answering = (response: Response) => async (url: RequestInfo | URL, init?: RequestInit) => (seen.push({ url: String(url), init: init! }), response)
    expect(await freshFrameCode('kehikot.notes', answering(Response.json({ ok: true, code })))).toBe(code)
    expect(seen[0]).toMatchObject({ url: FRAME_CODE_PATH, init: { method: 'POST', body: '{"module":"kehikot.notes"}' } })
    expect(await freshFrameCode('kehikot.notes', answering(Response.json({ ok: false }, { status: 401 })))).toBeNull()
    expect(await freshFrameCode('kehikot.notes', answering(new Response('not json')))).toBeNull()
    expect(
      await freshFrameCode('kehikot.notes', async () => {
        throw new TypeError('Failed to fetch')
      }),
    ).toBeNull()
  })

  test('the frame asks for its code as it is made and on each retry, never from the modules reading', () => {
    const frame = readFileSync(join(ROOT, 'src/canvas/ModuleFrame.tsx'), 'utf8')
    const coded = readFileSync(join(ROOT, 'src/canvas/codedFrame.ts'), 'utf8')
    expect(coded.match(/freshFrameCode\(id\)/g)).toHaveLength(2)
    expect(frame).toContain('useCodedAddress(address, framed.id)')
    expect(frame).toContain('reloadCoded(frame, framed.id,')
    expect(frame).not.toContain('framed.frameCode')
    const server = readFileSync(join(ROOT, 'server/server.ts'), 'utf8')
    const addressed = server.slice(server.indexOf('function addressed<'), server.indexOf('function addressed<') + 400)
    expect(addressed).not.toContain('frameCode')
  })
})
