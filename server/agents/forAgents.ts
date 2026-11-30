import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import frozen from '../../FOR_AGENTS.md' with { type: 'text' }

import { QUIET_ENV } from '../base/quietEnv.ts'

/**
 * Kehikot's own changes for agents as one text: `FOR_AGENTS.md` with its numbered sections, which are
 * frozen, under one section per file of `for-agents/`. A file holds its bullets and no number, so two
 * pull requests that each add one do not meet. Its number is its place in main's first-parent order
 * of additions, after the frozen top number; a file taken out keeps its number, as an empty section.
 * So a merged change's number never changes. On a branch that is not merged it is PROVISIONAL.
 *
 * The order is only in the history, so the compiled host is given the text by `dev/build-sidecar.ts`,
 * and a host in development assembles it at start. Keep this file's imports few: the binary's entry
 * loads it before it knows whether it is a host at all.
 */

const ROOT = resolve(import.meta.dir, '..', '..')

const FOLDER = 'for-agents'
const NAME = /^for-agents\/[a-z0-9][a-z0-9-]*\.md$/
const BULLETS = /^- \S.*(?:\n- \S.*)?\n?$/

function git(root: string, args: string[]): string {
  const ran = Bun.spawnSync(['git', '-C', root, ...args], { env: QUIET_ENV, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore', timeout: 20_000 })
  if (ran.exitCode !== 0) throw new Error(`git ${args[0]}: ${ran.stderr.toString().trim() || `exit ${ran.exitCode}`}`)
  return ran.stdout.toString()
}

/** A change's file: its one or two bullets, each on one line. Throws on anything else (a heading would number itself). */
export function bulletsOf(path: string, text: string): string {
  const plain = text.replace(/\r\n?/g, '\n')
  if (!NAME.test(path)) throw new Error(`${path}: a change for agents is ${FOLDER}/<short-name>.md (a-z, 0-9 and -)`)
  if (!BULLETS.test(plain) || plain.includes('<!--')) throw new Error(`${path}: holds one or two bullets ("- …"), each on one line, and nothing else`)
  return plain.trimEnd()
}

/** The whole text, from the history of `root`. Throws when the history is not all there: never a number from part of it. */
export function assembleForAgents(root: string = ROOT, base: string = frozen): string {
  const [shallow, prefix] = git(root, ['rev-parse', '--is-shallow-repository', '--show-prefix']).split('\n')
  if (shallow !== 'false') throw new Error('this clone is shallow, and the numbers of changes for agents are counted in the whole history (fetch-depth: 0, or git fetch --unshallow)')
  if (prefix) throw new Error(`${root} is not the top of its repository`)
  const at = base.search(/^## \d+$/m)
  if (at < 0) throw new Error('FOR_AGENTS.md has no numbered section')
  const top = Number.parseInt(base.slice(at + 3), 10)

  /* Every addition in order; a removal leaves its place empty, and a rename keeps it. */
  const added: (string | null)[] = []
  const log = ['-c', 'log.follow=false', 'log', '--first-parent', '--diff-merges=first-parent', '--full-history', '-M', '--diff-filter=ADR', '--name-status', '--format=', '--reverse', 'HEAD', '--', FOLDER]
  for (const line of git(root, log).split('\n')) {
    const [kind, path, to] = line.split('\t')
    if (!kind || !path) continue
    const was = added.indexOf(path)
    if (kind === 'A') added.push(path)
    else if (was >= 0) added[was] = kind === 'D' ? null : to!
  }
  const sections = added.map((path, i) => `## ${top + i + 1}\n\n${path ? `${bulletsOf(path, readFileSync(join(root, path), 'utf8'))}\n\n` : ''}`)
  return base.slice(0, at) + sections.reverse().join('') + base.slice(at)
}

let embedded: string | null = null

/** Called once, by the compiled binary's entry, before `server.ts` loads. */
export function embedForAgents(text: string): void {
  embedded = text
}

/** The text this host runs with: what it was built with, else assembled here, else the frozen sections alone. */
export function hostNotes(root: string = ROOT): string {
  if (embedded !== null) return embedded
  try {
    return assembleForAgents(root)
  } catch (error) {
    console.warn(`[agents] the changes in ${FOLDER}/ are left out: ${error instanceof Error ? error.message : String(error)}`)
    return frozen
  }
}
