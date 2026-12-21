import type { Database } from 'bun:sqlite'

import { type ModuleSkill } from 'kehikot-module-protocol'

import { type AgentSettings } from '../../src/shared/agentSettings.ts'
import { type Door, type Runner } from './register.ts'

/** One registered module (or the host itself) as the last sweep saw it. */
export interface ModuleSeen {
  id: string
  name: string
  answering: boolean
  /** Its manifest's version, for noticing a change. */
  version: string | null
  /** The door to connect, or null: no door, not answering, or its name refused. */
  door: Door | null
  /** Why its declared door name cannot be used (`nameRefusal`), or null. */
  refusal: string | null
  /** The registration's origin, where its skills are fetched. */
  origin: string
  skills: readonly ModuleSkill[]
  /**
   * It installs skills itself, for its own agent (protocol 2.23.0, `installsSkills`): its skills are
   * never installed in the personal skills folder, and are told to it as `everywhere` instead.
   */
  installs?: boolean
}

export interface SyncDeps {
  db: Database
  /** Every registered module now, and the host's own door. */
  modules(): Promise<ModuleSeen[]>
  /** The agent's MCP servers as read now (`agentKnows`). */
  known(): Map<string, unknown>
  /** How `claude` is run. Tests pass their own. */
  run?: Runner
  /** Where skills are installed (`claudeSkillsDir`). */
  skillsRoot(): string
  fetcher?: typeof fetch
  /**
   * A module's name for the words about a kehikko-bound skill, for one that is
   * not registered here. Registered modules are named as the sweep saw them;
   * otherwise `nameFromId`.
   */
  nameOf?(id: string): string | null
  /** The names of the modules that load kehikko-bound skills into their agent sessions (`skillLoaders`). Absent: said generally. */
  loaders?(): string[]
  /** One change made: one line in the Inbox. */
  tell(line: string): void
  /** What could not be done, as the one quiet item; empty clears it. */
  trouble(problems: string[]): void
  /**
   * Before each run of the loop (`AgentSync`): read the agent module's choice into the stored copy
   * (`refreshChoice` in `agentSetup.ts`). Absent: the stored copy as it is.
   */
  refresh?(): Promise<unknown>
  /**
   * Every module id the registry holds now, a file it would not read included,
   * or null when the registry could not be read. Asked after `modules`. Absent:
   * no skill is ever tidied away.
   */
  registry?(): ReadonlySet<string> | null
}

export interface SyncRun {
  deps: SyncDeps
  settings: AgentSettings
  problems: string[]
  transient: boolean
  tell(line: string): void
}
