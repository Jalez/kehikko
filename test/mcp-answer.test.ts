import { describe, expect, test } from 'bun:test'
import { mcpAnswer } from '../behaviour/harness/mcpAnswer.ts'

const result = { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'Done' }] } }
const listChanged = { jsonrpc: '2.0', method: 'notifications/tools/list_changed' }
const sse = (...messages: unknown[]) => messages.map((one) => `event: message\ndata: ${JSON.stringify(one)}\n\n`).join('')

describe('the behaviour harness reads an MCP answer', () => {
  test('plain JSON', () => {
    expect(mcpAnswer(JSON.stringify(result), 1, 'application/json')).toEqual(result)
  })

  test('an event stream: the notification is skipped, the answer with the request id is taken', () => {
    expect(mcpAnswer(sse(listChanged, result), 1, 'text/event-stream')).toEqual(result)
  })

  test('a stream is recognised by its body when the content type is missing', () => {
    expect(mcpAnswer(sse(listChanged, result), 1)).toEqual(result)
  })

  test('a stream of notifications only fails clearly', () => {
    expect(() => mcpAnswer(sse(listChanged), 1, 'text/event-stream')).toThrow('held no answer to request 1')
  })
})
