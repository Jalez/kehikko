import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

type Env = Record<string, string | undefined>

/**
 * Claude Code's settings file, where the Claude module's SessionStart hook
 * goes. Resolved the way `claudeSkillsDir` resolves the skills folder, so
 * `CLAUDE_CONFIG` (the test suite's scratch config) moves it too.
 */
export function claudeSettingsFile(env: Env = process.env): string {
  if (env.CLAUDE_CONFIG) return join(dirname(env.CLAUDE_CONFIG), '.claude', 'settings.json')
  if (env.CLAUDE_CONFIG_DIR) return join(env.CLAUDE_CONFIG_DIR, 'settings.json')
  return join(env.HOME || homedir(), '.claude', 'settings.json')
}
