import type { Database } from 'bun:sqlite'
import { readdirSync } from 'node:fs'

import { isKehikkoBound, type ModuleSkill } from 'kehikot-module-protocol'

import { active, automatic, type ModuleSync } from '../../src/shared/agentSettings.ts'
import { boundLeft, forgetBoundLeft, forgetLeft, leftSkills, recordBoundLeft, recordLeft } from '../settings/agentSettings.ts'
import { agentSays, boundSays } from '../../src/shared/skills.ts'
import { LOADED_SOMEWHERE, loadedWhere } from '../../src/shared/providers.ts'
import { fetchSkillText, isMachineRegistry, readLocal, sha256, statusOf, syncSkill, thisRegistry } from './skills.ts'
import type { ModuleSeen, SyncRun } from './syncInputs.ts'

interface SkillRun extends SyncRun {
  nameOf(id: string): string
  leftBound: ReturnType<typeof boundLeft>
}

export async function skillsFor(sync: SkillRun, one: ModuleSeen): Promise<ModuleSync['skills']> {
  const { deps, settings, problems, tell } = sync
  const root = deps.skillsRoot()
  const auto = automatic(settings, 'skills', one.id)
  const excepted = active(settings, 'skills') && !auto
  const out: ModuleSync['skills'] = []
  for (const skill of one.skills) {
    const local = readLocal(root, skill.name, one.id)
    const where = `${root}/${skill.name}`
    /* Written for the agent its module runs, and installed there by that module: never here. One
       an older host put here is taken away when untouched, like a kehikko-bound one; one the
       person changed is theirs. */
    if (one.installs) {
      out.push(agentSkill(sync, root, one, skill, local))
      continue
    }
    if (isKehikkoBound(skill)) {
      out.push(boundFor(sync, one, skill, local, where))
      continue
    }
    if (excepted) {
      out.push({ name: skill.name, state: 'excepted' })
      continue
    }
    if (local.kind === 'taken') {
      if (auto) problems.push(`The /${skill.name} skill from ${one.name} was not installed: ${where} is ${local.who}. Kehikot left it alone.`)
      out.push({ name: skill.name, state: 'taken' })
      continue
    }
    if (local.kind === 'edited') {
      if (auto) problems.push(`The /${skill.name} skill from ${one.name} was changed by you, so Kehikot does not update it (${where}).`)
      out.push({ name: skill.name, state: 'edited' })
      continue
    }
    if (!auto) {
      out.push({ name: skill.name, state: statusOf(local, null) })
      continue
    }
    const fetched = await fetchSkillText(one.origin, skill.name, deps.fetcher)
    if (!fetched.ok) {
      sync.transient = true
      problems.push(`The /${skill.name} skill from ${one.name} could not be read: ${fetched.why}`)
      out.push({ name: skill.name, state: 'failed' })
      continue
    }
    if (local.kind === 'ours' && local.marker!.sha256 === sha256(fetched.text)) {
      out.push({ name: skill.name, state: 'installed' })
      continue
    }
    const mode = local.kind === 'absent' ? 'install' : 'update'
    const done = syncSkill(root, one.id, skill, mode, fetched.text)
    if (done.ok) {
      tell(`${mode === 'install' ? 'Installed' : 'Updated'} the /${skill.name} skill for your agent`)
      out.push({ name: skill.name, state: 'installed' })
    } else {
      sync.transient = true
      problems.push(`The /${skill.name} skill from ${one.name} could not be ${mode === 'install' ? 'installed' : 'updated'}: ${done.why}`)
      out.push({ name: skill.name, state: 'failed' })
    }
  }
  return out
}

function agentSkill(sync: SyncRun, root: string, one: ModuleSeen, skill: ModuleSkill, local: ReturnType<typeof readLocal>): ModuleSync['skills'][number] {
  const { problems, tell } = sync
  const agent = agentSays(one.name)
  if (local.kind === 'edited') {
    return { name: skill.name, state: 'edited', agent }
  }
  if (local.kind === 'ours') {
    const done = syncSkill(root, one.id, skill, 'remove')
    if (!done.ok) {
      sync.transient = true
      problems.push(`The /${skill.name} skill from ${one.name} is in your agent’s skills folder and could not be removed: ${done.why}`)
      return { name: skill.name, state: 'failed', agent }
    }
    tell(`Removed the /${skill.name} skill from your agent’s skills folder. ${agent}`)
  }
  return { name: skill.name, state: 'agent', agent }
}

/**
 * A kehikko-bound skill: never installed for every conversation. An untouched
 * install of this module's is removed through `syncSkill`; an edited one is
 * left and said once; anything else under that name is not Kehikot's.
 */
function boundFor(sync: SkillRun, one: ModuleSeen, skill: ModuleSkill, local: ReturnType<typeof readLocal>, where: string): ModuleSync['skills'][number] {
  const { deps, problems, tell, leftBound, nameOf } = sync
  const bound = boundSays(one.id, skill.needs ?? [], nameOf)
  if (local.kind === 'edited') {
    if (leftBound.get(skill.name) !== one.id) {
      recordBoundLeft(deps.db, skill.name, one.id)
      tell(`Left the /${skill.name} skill (${where}) in every conversation because you changed it. ${bound}; delete that folder to have it only there`)
    }
    return { name: skill.name, state: 'edited', bound }
  }
  if (leftBound.has(skill.name)) forgetBoundLeft(deps.db, skill.name)
  if (local.kind === 'ours') {
    const done = syncSkill(deps.skillsRoot(), one.id, skill, 'remove')
    if (!done.ok) {
      sync.transient = true
      problems.push(`The /${skill.name} skill from ${one.name} is in every conversation and could not be removed: ${done.why}`)
      return { name: skill.name, state: 'failed', bound }
    }
    tell(`Removed the /${skill.name} skill from every conversation. ${bound}, ${deps.loaders ? loadedWhere(deps.loaders()) : LOADED_SOMEWHERE}`)
  }
  return { name: skill.name, state: 'bound', bound }
}

/**
 * The skills of modules no longer registered: each untouched install whose
 * marker names such a module is removed through `syncSkill`, which refuses
 * anything else; one the person changed is left and said once (`skill_left`).
 *
 * Not held to the settings: Kehikot installed these — from the sync or from a
 * press in a module's Skills window — so it takes them away with the module.
 * A folder with no marker, or one naming a module still registered, is never
 * looked at twice.
 *
 * Only this host's own installs: a marker names the registry of the host that
 * wrote it, and a host with another registry (a scratch or dev one, sharing the
 * person's agent config) has not seen that module uninstalled — its registry
 * simply never held it. A marker from before the registry was recorded is
 * tidied only by a host on the machine's own registry, which is where every
 * such marker was written in practice.
 */
export function tidySkills(
  db: Database,
  root: string,
  registry: ReadonlySet<string>,
  tell: (line: string) => void,
  here: { registry: string; machine: boolean } = { registry: thisRegistry(), machine: isMachineRegistry() },
): { removed: string[]; left: string[]; problems: string[] } {
  const removed: string[] = []
  const left: string[] = []
  const problems: string[] = []
  const said = leftSkills(db)
  let names: string[]
  try {
    names = readdirSync(root, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? [entry.name] : []))
  } catch {
    names = []
  }
  const still = new Set<string>()
  for (const name of names.sort()) {
    const marker = readLocal(root, name, '').marker
    if (!marker || registry.has(marker.module)) continue
    if (marker.registry ? marker.registry !== here.registry : !here.machine) continue
    const local = readLocal(root, name, marker.module)
    if (local.kind === 'edited') {
      still.add(name)
      left.push(name)
      if (said.get(name) !== marker.module) {
        recordLeft(db, name, marker.module)
        tell(`Left the /${name} skill (${root}/${name}): ${marker.module}, which installed it, is no longer installed, and you changed it`)
      }
      continue
    }
    if (local.kind !== 'ours') continue
    const done = syncSkill(root, marker.module, { name, summary: '', version: marker.version }, 'remove')
    if (done.ok) {
      removed.push(name)
      tell(`Removed the /${name} skill: ${marker.module}, which installed it, is no longer installed`)
    } else {
      problems.push(`The /${name} skill of ${marker.module}, which is no longer installed, could not be removed: ${done.why}`)
    }
  }
  for (const name of said.keys()) if (!still.has(name)) forgetLeft(db, name)
  return { removed, left, problems }
}
