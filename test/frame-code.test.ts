import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { FRAME_PARAM } from 'kehikot-module-protocol'
import { frameCode, frameCodes, mintLaunchSecret } from 'kehikot-module-protocol/serve'

import { codedFrame } from '../src/shared/moduleAddress.ts'

/* Protocol 2.151.0: a frame on its stable address (`<label>.kehikot.localhost`) is another host name than
   the page, so the page's session cookie never reaches it. The host hands every framed module a fresh
   frame code with each reading; the page opens the frame with the one in hand. */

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

describe('where the codes are made and used', () => {
  test('the host hands every framed module a fresh code, on its port or its address alike', () => {
    const server = readFileSync(join(ROOT, 'server/server.ts'), 'utf8')
    const addressed = server.slice(server.indexOf('function addressed<'), server.indexOf('function addressed<') + 600)
    expect(addressed).toContain('frameCode(LAUNCH_SECRET, presence.id)')
    expect(addressed).not.toContain('if (!ADDRESSES || !presence.module) return presence')
  })

  test('a new code is never a new src: the frame reads it through a ref, keyed on the entry alone', () => {
    const frame = readFileSync(join(ROOT, 'src/canvas/ModuleFrame.tsx'), 'utf8')
    expect(frame).toContain('codedFrame(framedAddress(framed.entry, themeRef.current, plumbedRef.current), codeRef.current), [framed.entry])')
    expect(frame).toContain("frame.setAttribute('src', codedFrame(src, codeRef.current))")
  })
})
