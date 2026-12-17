import { KEHIKKO_SKILL_LIMITS, type KehikkoSkill } from 'kehikot-module-protocol'

import rootText from '../../skills/kehikko-root/SKILL.md' with { type: 'text' }
import { readSkillText } from './kehikkoSkills.ts'

/**
 * The Root skill (Jalez/kehikko#938): the stance of the conversation that orchestrates a project's spaces.
 *
 * Handed to conversations placed at Root and to no other, with the kehikko's skills in the answer to `POST /host/place`.
 * Every agent module loads those at a start and lists them again after a compaction or a clear, so it needs no module's
 * change. Not one of `OWN_SKILLS`: those are installed for every conversation, and each would pay for its description.
 */
export const ROOT_SKILL: Readonly<KehikkoSkill> = (() => {
  const parts = readSkillText(rootText)
  if (!parts) throw new Error('skills/kehikko-root/SKILL.md does not read as a skill')
  return { name: 'kehikko-root', description: parts.description, text: rootText }
})()

/** Whether a conversation's record places it at Root: it has one, and it names no space. No record is not Root. */
export const atRoot = (record: { epic: string | null; parts: readonly string[]; space?: readonly string[] | null } | null | undefined): boolean =>
  !!record && record.epic === null && record.parts.length === 0 && !record.space?.length

/**
 * The skills a Root conversation is handed: the Root skill, then the person's for its kehikko. A skill of the person's
 * by the same name stands in for it, and a full list is left as it is (a longer one is refused whole by the protocol).
 */
export function withRootSkill<T extends KehikkoSkill>(skills: readonly T[]): (T | Readonly<KehikkoSkill>)[] {
  if (skills.length >= KEHIKKO_SKILL_LIMITS.MOST || skills.some((one) => one.name === ROOT_SKILL.name)) return [...skills]
  return [ROOT_SKILL, ...skills]
}

/** The Root skill as `kehikko_skills` says it: Kehikot's own words, never said to be the person's. */
export const ROOT_SKILL_SAID = `The skill ${ROOT_SKILL.name}, Kehikot’s own for a conversation at Root:\n\n${ROOT_SKILL.text}`

/** Its line under the kehikko's skills in that tool's list, for a conversation at Root. */
export const ROOT_SKILL_LINE = `Kehikot’s own for this conversation, at Root:\n- ${ROOT_SKILL.name} — ${JSON.stringify(ROOT_SKILL.description)}`
