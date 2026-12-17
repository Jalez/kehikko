import { isSkillName } from 'kehikot-module-protocol'

import { kehikkoSkillsText, listKehikkoSkills } from '../../projects/kehikkoSkills.ts'
import { projectById } from '../../projects/projects.ts'
import { atRoot, ROOT_SKILL, ROOT_SKILL_LINE, ROOT_SKILL_SAID } from '../../projects/rootSkill.ts'
import { KEHIKKO_PROPERTY } from '../params.ts'
import { kehikkoTool } from '../tool.ts'

export const kehikkoSkills = kehikkoTool({
  name: 'kehikko_skills',
  schema: {
    description:
      'The skills the person wrote for a kehikko (protocol 2.53.0): instructions for every agent session on it, '
      + 'whichever module runs the session and whatever space it works in. Without name: each skill’s name and its '
      + 'one-line description, which says when to use it. With name: that skill’s whole text (its SKILL.md), to '
      + 'follow as a skill when it fits the task — the way to read one this conversation did not load because the '
      + 'person added or changed it after the conversation started. Read-only: only the person adds, changes or '
      + 'removes a kehikko’s skills, from the kehikko menu; no tool does.',
    annotations: { title: 'This kehikko’s skills', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        ...KEHIKKO_PROPERTY,
        name: { type: 'string', maxLength: 40, description: 'One skill’s name, for its whole text. Left out: the list.' },
      },
      required: [],
    },
  },
  run({ door, canvas, placed }, args) {
    if (args.name !== undefined && (typeof args.name !== 'string' || !isSkillName(args.name))) {
      return { text: 'name is one skill’s name, as the list prints it (lowercase words joined by dashes), or left out.', failed: true }
    }
    const project = canvas.project === null ? null : projectById(door.db, canvas.project)
    const skills = listKehikkoSkills(project?.path ?? null, canvas.key)
    /* Kehikot's own Root skill (`rootSkill.ts`): read by name anywhere, listed at Root. The person's by that name stands in for it. */
    const own = !skills.some((one) => one.name === ROOT_SKILL.name)
    if (own && args.name === ROOT_SKILL.name) return { text: ROOT_SKILL_SAID, failed: false }
    const said = kehikkoSkillsText(canvas, skills, args.name as string | undefined)
    return own && args.name === undefined && atRoot(placed()?.here) ? { ...said, text: `${said.text}\n${ROOT_SKILL_LINE}` } : said
  },
})
