import { defineSteps } from 'kehikot-module-protocol/testing/gherkin'
import type { Header } from '../harness/header.ts'
import { expect } from 'bun:test'
import { headerItemsSchema, pressPassResult } from 'kehikot-module-protocol'
import { PressPasses } from '../../server/page/pressPasses.ts'
import { pressingOption, pressing, wantsPressPass } from '../../src/shared/header.ts'

const binding = { value: 'b', optionAction: 'edit' as const, token: 'revision', text: 'New' }
const press = { item: 'view', ...binding }
const header = headerItemsSchema.parse([{ kind: 'go', id: 'view', label: 'View', options: [
  { id: 'a', label: 'A' }, { id: 'b', label: 'B', token: binding.token, edit: { text: 'B' } },
] }])

export const optionActionSteps = defineSteps<Header>((define) => {
  define('the pass identifies the exact edit and cannot be used twice', () => {
    const passes = new PressPasses()
    const pass = passes.issue('example', press.item, binding)
    expect(pressPassResult.parse(passes.take(pass))).toEqual({ person: true, module: 'example', ...press })
    expect(passes.take(pass)).toEqual({ person: false })
    expect(wantsPressPass(header, press, false)).toBe(false)
    expect(wantsPressPass(header, press, true)).toBe(true)
    expect(wantsPressPass(header, { item: 'view', value: 'b' }, true)).toBe(false)
  })

  define('the module receives nothing if the revision changed or the action is unavailable', async () => {
    for (const change of [{ token: 'old' }, { value: 'a' }, { optionAction: 'delete' as const, text: undefined }]) {
      const result = await pressing(header, { ...press, ...change }, 'Example', () => { throw Error('sent') })
      expect(result.ok).toBe(false)
    }
  })

  define('I can reselect the current choice, cancel, edit and confirm removal on the second row without selecting it', () => {
    const result = Bun.spawnSync(['bun', 'behaviour/harness/optionActions.tsx'])
    if (result.exitCode) throw Error(result.stderr.toString())
  })

  define('the host refuses an agent press, a missing pass or a choice withdrawn while issuing the pass', async () => {
    const send = () => { throw Error('sent') }
    const agent = await pressingOption(() => header, press, false, () => { throw Error('minted') }, 'Example', send)
    expect(agent.ok).toBe(false)
    const missing = await pressingOption(() => header, press, true, async () => null, 'Example', send)
    expect(missing.ok).toBe(false)
    let current = header
    const stale = await pressingOption(() => current, press, true, async offered => {
      expect(offered).toEqual(binding)
      current = []
      return 'p'.repeat(32)
    }, 'Example', send)
    expect(stale.ok).toBe(false)
  })
})
