import { describe, expect, test } from 'bun:test'

import { DELEGATE_SAYS } from '../server/agents/orchestrator/orchestration.ts'
import { editSpace, DELEGATE_CREATE } from '../server/mcp/tools/editSpace.ts'
import { DELEGATE_START, startInSpaceTool } from '../server/mcp/tools/orchestrator.ts'

/* The person's decision: a space delegates to its sub-spaces, at every depth. Said in the tools and in my_place. */
describe('a space delegates to its sub-spaces', () => {
  test('start_in_space says it in one line', () => {
    expect(startInSpaceTool.schema.description).toContain(DELEGATE_START)
    for (const said of ['sub-space', 'brief for just that task', 'own subagents', 'report comes back']) expect(DELEGATE_START).toContain(said)
  })
  test('edit_space’s create says it in one line', () => {
    expect(editSpace.schema.description).toContain(DELEGATE_CREATE)
    for (const said of ['substantial', 'create one', 'start_in_space']) expect(DELEGATE_CREATE).toContain(said)
  })
  test('my_place says it under the sub-spaces', () => {
    for (const said of ['start_in_space', 'send_message', 'brief for just that task', 'own subagents', 'edit_space', 'small glue', 'reports back']) expect(DELEGATE_SAYS).toContain(said)
  })
})
