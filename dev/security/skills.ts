/**
 * The skills this host ships (`skills/<name>/SKILL.md`), installed into the person's agent: each pre-approves only what
 * it may run unasked. A wide `allowed-tools` would let an agent act for the person with no prompt at all.
 */
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { TOOL_NAMES } from '../../server/mcp/names.ts'
import { OWN_SKILLS, REPLACED_SKILLS } from '../../src/shared/skills.ts'
import { type Check, HOST, read, sameList } from './source.ts'

/** A door tool that only reads: pre-approvable in any skill. */
const reads = (tool: string) => /^read_/.test(tool) || tool === 'my_place'

/** The one acting tool a skill may pre-approve, because pressing it is the skill: and nothing else that acts. */
const ACTING: Readonly<Record<string, readonly string[]>> = {
  'kehikko-jump': ['jump'],
  'kehikko-performance': ['record_performance'],
}

/** The only shell commands a skill pre-approves, exactly as written. */
const BASH: Readonly<Record<string, readonly string[]>> = {
  'kehikot-module': [
    'Bash(curl -fsSL https://raw.githubusercontent.com/Jalez/kehikko-protocol/main/docs/building-a-module.md)',
    'Bash(bun test)',
    'Bash(bun run typecheck)',
    'Bash(bun run check:door)',
    'Bash(bun run check:parts)',
  ],
}

/** The skills under `skills/` the host does not install for the person, with why. */
const NOT_SHIPPED: Readonly<Record<string, string>> = {
  'kehikko-root': 'loaded by a Root conversation from the repository, not installed by the Settings sync',
}

export const SHIPPED_SKILLS: Check = {
  name: 'the shipped skills keep their names and a limited allowed-tools',
  replaces: 'own-skills.test.ts',
  problems() {
    const out: string[] = []
    const folders = readdirSync(join(HOST, 'skills')).filter((name) => existsSync(join(HOST, 'skills', name, 'SKILL.md')))
    out.push(...sameList('skills/ against OWN_SKILLS (src/shared/skills.ts)', folders.filter((name) => !(name in NOT_SHIPPED)).sort(), OWN_SKILLS.map((one) => one.name).sort()))
    for (const name of folders) {
      const text = read(join('skills', name, 'SKILL.md'))
      const front = text.split('---')[1] ?? ''
      if (!new RegExp(`^name: ${name}$`, 'm').test(front)) out.push(`skills/${name}/SKILL.md does not say name: ${name}.`)
      const said = /^allowed-tools: (.*)$/m.exec(front)?.[1]
      if ((REPLACED_SKILLS as readonly string[]).includes(name)) {
        if (said !== undefined) out.push(`${name} is an old name kept as an alias: it pre-approves nothing.`)
        if (!front.includes('disable-model-invocation: true')) out.push(`${name} is an old name kept as an alias: an agent never invokes it on its own.`)
        continue
      }
      for (const tool of said?.split(/,\s*/) ?? []) {
        const door = /^mcp__kehikko__(\w+)$/.exec(tool)?.[1]
        if (door !== undefined) {
          if (!(TOOL_NAMES as readonly string[]).includes(door)) out.push(`${name} pre-approves ${tool}, which the door does not have.`)
          else if (!reads(door) && !ACTING[name]?.includes(door)) out.push(`${name} pre-approves ${tool}, which acts: only reading is pre-approved.`)
        } else if (tool.startsWith('Bash')) {
          if (!BASH[name]?.includes(tool)) out.push(`${name} pre-approves ${tool}: only the listed commands, each exactly, are.`)
        } else out.push(`${name} pre-approves ${tool}: only the kehikko door's reading tools and listed commands are.`)
      }
    }
    return out
  },
}
