import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { machineDir, modulesDir } from '../base/machineDirs.ts'
import { type SkillStatus } from '../../src/shared/skills.ts'

type Env = Record<string, string | undefined>

/** The file beside SKILL.md that says Kehikot installed it. */
export const MARKER = '.kehikot-skill.json'
export const SKILL_FILE = 'SKILL.md'

/**
 * Where Claude Code reads personal skills: `~/.claude/skills`.
 *
 * Beside the config file `agentConfigFile` names, so `CLAUDE_CONFIG` (which
 * the test suite points at a scratch `claude.json`) moves this too and a test
 * never reaches the real home. Otherwise `CLAUDE_CONFIG_DIR`, Claude Code's
 * own override, then the home directory.
 */
export function claudeSkillsDir(env: Env = process.env): string {
  if (env.CLAUDE_CONFIG) return join(dirname(env.CLAUDE_CONFIG), '.claude', 'skills')
  if (env.CLAUDE_CONFIG_DIR) return join(env.CLAUDE_CONFIG_DIR, 'skills')
  return join(env.HOME || homedir(), '.claude', 'skills')
}

export const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

/** What the marker records. */
export interface SkillMarker {
  module: string
  name: string
  version: string
  sha256: string
  at: string
  /**
   * The registry of the host that wrote it (`thisRegistry`), so that only that
   * host tidies it away when its module is gone. Absent from markers written
   * before it was recorded.
   */
  registry?: string
}

/** This host's registry folder, resolved: what a marker it writes names. */
export function thisRegistry(env: Env = process.env): string {
  return resolve(modulesDir(env))
}

/** Whether this host's registry is the machine's own (`<machine dir>/modules`), not a scratch or dev one. */
export function isMachineRegistry(env: Env = process.env): boolean {
  return thisRegistry(env) === resolve(join(machineDir(env), 'modules'))
}

/** What is on disk under one name, read against the module asking. */
export interface LocalSkill {
  /** `absent`, `taken` (not this module's, or not Kehikot's), `edited`, or `ours` (untouched). */
  kind: 'absent' | 'taken' | 'edited' | 'ours'
  marker: SkillMarker | null
  /** The installed SKILL.md, when there is one. */
  text: string | null
  /** For `taken`: whose it is, in words. */
  who?: string
}

function readMarker(path: string): SkillMarker | null {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Partial<SkillMarker>
    if (typeof raw.module !== 'string' || typeof raw.sha256 !== 'string' || typeof raw.name !== 'string') return null
    return {
      module: raw.module,
      name: raw.name,
      version: String(raw.version ?? ''),
      sha256: raw.sha256,
      at: String(raw.at ?? ''),
      ...(typeof raw.registry === 'string' && raw.registry ? { registry: raw.registry } : {}),
    }
  } catch {
    return null
  }
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

/** What is installed under `name`, as far as `module` is concerned. */
export function readLocal(root: string, name: string, module: string): LocalSkill {
  const dir = join(root, name)
  if (!existsSync(dir)) return { kind: 'absent', marker: null, text: null }
  const text = statSync(dir).isDirectory() ? readText(join(dir, SKILL_FILE)) : null
  const marker = readMarker(join(dir, MARKER))
  if (!marker) return { kind: 'taken', marker: null, text, who: 'a skill Kehikot did not install' }
  if (marker.module !== module) {
    return { kind: 'taken', marker, text, who: `a skill ${marker.module} installed` }
  }
  /* Anything but the two files is the person's addition, and so is a text that is not what was written. */
  const extra = readdirSync(dir).some((entry) => entry !== SKILL_FILE && entry !== MARKER)
  if (text === null || extra || sha256(text) !== marker.sha256) return { kind: 'edited', marker, text }
  return { kind: 'ours', marker, text }
}

/** One local reading and the module's current text, as a status. */
export function statusOf(local: LocalSkill, current: string | null): SkillStatus {
  if (local.kind === 'absent') return 'absent'
  if (local.kind === 'taken') return 'taken'
  if (local.kind === 'edited') return 'edited'
  if (current !== null && sha256(current) !== local.marker!.sha256) return 'outdated'
  return 'installed'
}
