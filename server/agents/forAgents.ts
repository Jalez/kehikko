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
 * and a host in development assembles it after it starts, without holding the loop: `git log` over the
 * whole history grows with every merge, and two `spawnSync`s of it held every development start (and the
 * start's budget test) before the page was served. Keep this file's imports few: the binary's entry
 * loads it before it knows whether it is a host at all.
 */

const ROOT = resolve(import.meta.dir, '..', '..')

const FOLDER = 'for-agents'
const NAME = /^for-agents\/[a-z0-9][a-z0-9-]*\.md$/
const BULLETS = /^- \S.*(?:\n- \S.*)?\n?$/

async function git(root: string, args: string[]): Promise<string> {
  const ran = Bun.spawn(['git', '-C', root, ...args], { env: QUIET_ENV, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore', timeout: 20_000 })
  const [out, err, code] = await Promise.all([new Response(ran.stdout).text(), new Response(ran.stderr).text(), ran.exited])
  if (code !== 0) throw new Error(`git ${args[0]}: ${err.trim() || `exit ${code}`}`)
  return out
}

/** A change's file: its one or two bullets, each on one line. Throws on anything else (a heading would number itself). */
export function bulletsOf(path: string, text: string): string {
  const plain = text.replace(/\r\n?/g, '\n')
  if (!NAME.test(path)) throw new Error(`${path}: a change for agents is ${FOLDER}/<short-name>.md (a-z, 0-9 and -)`)
  if (!BULLETS.test(plain) || plain.includes('<!--')) throw new Error(`${path}: holds one or two bullets ("- …"), each on one line, and nothing else`)
  return plain.trimEnd()
}

/** The whole text, from the history of `root`. Throws when the history is not all there: never a number from part of it. */
export async function assembleForAgents(root: string = ROOT, base: string = frozen): Promise<string> {
  const [shallow, prefix] = (await git(root, ['rev-parse', '--is-shallow-repository', '--show-prefix'])).split('\n')
  if (shallow !== 'false') throw new Error('this clone is shallow, and the numbers of changes for agents are counted in the whole history (fetch-depth: 0, or git fetch --unshallow)')
  if (prefix) throw new Error(`${root} is not the top of its repository`)
  const at = base.search(/^## \d+$/m)
  if (at < 0) throw new Error('FOR_AGENTS.md has no numbered section')
  const top = Number.parseInt(base.slice(at + 3), 10)

  /* Every addition in order; a removal leaves its place empty, and a rename keeps it. */
  const added: (string | null)[] = []
  const log = ['-c', 'log.follow=false', 'log', '--first-parent', '--diff-merges=first-parent', '--full-history', '-M', '--diff-filter=ADR', '--name-status', '--format=', '--reverse', 'HEAD', '--', FOLDER]
  for (const line of (await git(root, log)).split('\n')) {
    const [kind, path, to] = line.split('\t')
    if (!kind || !path) continue
    const was = added.indexOf(path)
    if (kind === 'A') added.push(path)
    else if (was >= 0) added[was] = kind === 'D' ? null : to!
  }
  const texts = await Promise.all(added.map((path) => (path ? Bun.file(join(root, path)).text() : null)))
  const sections = added.map((path, i) => `## ${top + i + 1}\n\n${path ? `${bulletsOf(path, texts[i]!)}\n\n` : ''}`)
  return base.slice(0, at) + sections.reverse().join('') + base.slice(at)
}

let embedded: string | null = null

/** Called once, by the compiled binary's entry, before `server.ts` loads. */
export function embedForAgents(text: string): void {
  embedded = text
}

/** The text this host runs with: what it was built with, else assembled here, else the frozen sections alone. */
export async function hostNotes(root: string = ROOT): Promise<string> {
  if (embedded !== null) return embedded
  try {
    return await assembleForAgents(root)
  } catch (error) {
    console.warn(`[agents] the changes in ${FOLDER}/ are left out: ${error instanceof Error ? error.message : String(error)}`)
    return frozen
  }
}
