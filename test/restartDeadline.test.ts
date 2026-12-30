import { expect, test } from 'bun:test'
import { askRestart } from '../src/host/restartModule.ts'

for (const stall of ['ordinary', 'arm', 'confirm']) {
  test(`restart releases the pending cover when ${stall} stalls`, async () => {
    const calls: string[] = []
    const request = async (_url: string, init: RequestInit) => {
      const press = JSON.parse(String(init.body)).press ?? 'ordinary'
      calls.push(press)
      if (press !== stall) return Response.json({ ok: true, armed: { token: 'fixture' } })
      return new Promise<Response>((_, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      })
    }
    const result = await askRestart('fixture', { kept: stall !== 'ordinary' }, request, 30)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.why).toContain('may still')
    expect(calls).toEqual(stall === 'confirm' ? ['arm', 'confirm'] : [stall])
  })
}

test('a stalled response body reports the deadline even after headers arrived', async () => {
  const result = await askRestart('fixture', {}, async (_url, init) => new Response(new ReadableStream({
    start(controller) {
      init.signal?.addEventListener('abort', () => controller.error(init.signal?.reason))
    },
  })), 30)
  expect(result.ok).toBe(false)
  if (!result.ok) expect(result.why).toContain('may still')
})

test('an immediate refusal keeps the host reason and detail', async () => {
  const refusal = { ok: false, why: 'Fixture refused', detail: ['Fixture detail'] }
  expect(await askRestart('fixture', {}, async () => Response.json(refusal, { status: 409 }))).toEqual(refusal)
})
