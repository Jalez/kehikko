import { describe, expect, test } from 'bun:test'
import { footerItemsSchema } from 'kehikot-module-protocol'

import { PostingGate, postingKey } from '../src/shared/headerPostings.ts'

/*
 * #548: the page posted `/host/headers` every 15 s while a module's footer readout ticked, though the
 * server holds nothing of a readout it acts on. A posting is made when what the server uses moved.
 */

const footer = (rate: string, cpu: number, clear: 'idle' | 'busy' = 'idle') =>
  JSON.stringify([
    [
      'kehikot.monitor',
      footerItemsSchema.parse([
        { kind: 'text', id: 'rate', text: rate },
        { kind: 'meter', id: 'cpu', label: 'CPU', value: cpu, text: `${Math.round(cpu * 100)}%` },
        { kind: 'run', id: 'clear', label: 'Clear', state: clear },
      ]),
    ],
  ])
const declared = JSON.stringify([['kehikot.kanban', [{ kind: 'switch', id: 'view', label: 'View', value: 'a', options: [{ value: 'a', label: 'A' }] }]]])

describe('the page posts what is declared only when the server would hold something new', () => {
  test('an hour of a readout ticking every second is one posting', () => {
    const gate = new PostingGate()
    let posted = 0
    for (let second = 0; second < 3600; second++) {
      if (gate.take(postingKey(1, declared, footer(`${200 + (second % 50)}/min`, (second % 100) / 100), null, null))) posted++
    }
    expect(posted).toBe(1)
  })

  test('the same posting said again is not made', () => {
    const gate = new PostingGate()
    const key = postingKey(1, declared, '[]', null, null)
    expect(gate.take(key)).toBe(true)
    for (let i = 0; i < 100; i++) expect(gate.take(key)).toBe(false)
  })

  test('an offer, the header, the kehikko, the location or the address moving is posted at once', () => {
    const gate = new PostingGate()
    expect(gate.take(postingKey(1, declared, footer('1/min', 0.1), null, null))).toBe(true)
    expect(gate.take(postingKey(1, declared, footer('2/min', 0.2, 'busy'), null, null))).toBe(true)
    expect(gate.take(postingKey(1, '[]', footer('2/min', 0.2, 'busy'), null, null))).toBe(true)
    expect(gate.take(postingKey(2, '[]', footer('2/min', 0.2, 'busy'), null, null))).toBe(true)
    expect(gate.take(postingKey(2, '[]', footer('2/min', 0.2, 'busy'), '{"file":"a.ts"}', null))).toBe(true)
    expect(gate.take(postingKey(2, '[]', footer('2/min', 0.2, 'busy'), '{"file":"a.ts"}', '{"url":"https://example.org"}'))).toBe(true)
  })

  test('a fresh page with nothing declared posts nothing; a reopened stream says it all again', () => {
    const gate = new PostingGate()
    expect(gate.take(postingKey(1, '[]', '[]', null, null))).toBe(false)
    const key = postingKey(1, declared, '[]', null, null)
    expect(gate.take(key)).toBe(true)
    expect(gate.take(key, true)).toBe(true)
  })
})
