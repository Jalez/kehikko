import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { isModuleIcon, LIMITS, MODULE_ID } from 'kehikot-module-protocol'

import type { Ran, Runner } from '../git/feedback.ts'
import { trouble } from '../trackers/common.ts'
import { spell } from '../trackers/edit.ts'
import { protocolPin } from './moduleReleases.ts'
import { isReservedId } from '../../src/shared/hostIds.ts'

/**
 * "My modules": modules a person installs from a repository they can read,
 * which is on no official list.
 *
 * ## Why there is a second list
 *
 * The official list (`official.ts`) is what this host vouches for, and it is
 * published to every installed app. A module in a private repository cannot go
 * there — its name would be shown to everybody and Install would fail for
 * anybody without access — and a module somebody is still writing should not
 * have to. Before this, the only way in was by hand: clone into `installed/`,
 * `bun install`, write the registration, and the app knew nothing of it.
 *
 * ## What the list is
 *
 * One file in the machine directory (`myModulesFile`), beside the official
 * list's cache. This machine's alone: nothing here publishes it, proposes it,
 * sends it to a module or an agent, or reads another machine's. Each entry has
 * the same shape as an official one, plus the host its repository is on (a
 * GitLab is fine), and is installed through the same path (`installs.ts`
 * `begin`): cloned into `installed/<id>/`, `bun install --frozen-lockfile`,
 * registered — and, from then on, moved to its newest release before it
 * starts (or brought level with `main` while it has none) and removable, like
 * any other.
 *
 * ## Who adds to it
 *
 * The person, in the modules list, and nobody else. Every write is a route in
 * `PAGE_ONLY` (`guard.ts`) and there is no MCP tool for any of it: an agent
 * that could add a repository here could make this machine run whatever code
 * it liked.
 *
 * ## What is checked before anything is written
 *
 * With the person's own `gh` (or `glab`): that the repository can be read with
 * their login, and that it holds a Kehikot module — a `manifest.ts` built with
 * `kehikot-module-protocol` and a `package.json` that depends on it. The id,
 * name and summary are read out of that source, and the protocol package it
 * pins is what it needs (`meetsProtocol`, the same check as an official
 * entry's). The page shows those and the person confirms; the add checks it
 * all again rather than trusting what the page was shown.
 *
 * A repository already on the official list is installed as the official
 * module instead. An id the official list uses is refused: two modules cannot
 * answer to one name.
 *
 * ## The port
 *
 * From `MINE_PORT_FLOOR` (9000) up, never a port the official list names and
 * never one somebody else has: `minePort`.
 *
 * ## One installed by hand
 *
 * A checkout under `installed/` whose remote is on no list — `kehikot.flows`
 * was put there this way — is offered, in the list, as "Keep it as one of my
 * modules". Pressing it writes its entry (moving its registration off an
 * official port if it is on one). Nothing is adopted without that press.
 */

/** A module's repository path: `owner/repo`, or `group/sub/repo` on a GitLab. No segment reads as a flag or a path step. */
export const REPO = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}){1,5}$/
/** A host name, nothing else. */
export const HOST = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)+$/
export const TAG = /^[a-z][a-z0-9-]{0,23}$/

/* ------------------------------------------------------------------ *
 * What a repository says about itself, read as text
 * ------------------------------------------------------------------ */

/** Where a module's manifest is, in the order they are looked for. Every module so far keeps it at the root. */
export const MANIFEST_PATHS = ['manifest.ts', 'src/manifest.ts', 'server/manifest.ts'] as const

/**
 * What the files of a checkout on disk say a module is: its manifest read as text, never run.
 * Null when there is no readable manifest in the shape `describeModule` reads. Used for a registered
 * module that is not answering, so what it is called and drawn with follows its installed copy.
 */
export function describeFolder(dir: string): Extract<Described, { ok: true }> | null {
  const text = (path: string) => {
    try {
      return readFileSync(join(dir, path), 'utf8')
    } catch {
      return null
    }
  }
  for (const path of MANIFEST_PATHS) {
    const manifest = text(path)
    if (manifest === null) continue
    const described = describeModule(manifest, text('package.json'))
    return described.ok ? described : null
  }
  return null
}

/** What the source of a module says it is, before it is ever run. */
export type Described =
  | { ok: true; id: string; name: string; summary: string; tags: string[]; icon?: string; protocol?: string }
  | { ok: false; why: string }

/* One string literal in TypeScript source: '…', "…" or a template with no `${`. */
const LITERAL = /'((?:\\.|[^'\\\n])*)'|"((?:\\.|[^"\\\n])*)"|`((?:\\.|[^`\\$])*)`/y

function unquote(raw: string): string {
  return raw.replace(/\\(.)/g, (_, one: string) => (one === 'n' ? ' ' : one))
}

/** The string a key is given at `from` on: one literal, or several joined with `+`. Null when it is anything else. */
function stringAt(source: string, key: string, from = 0): string | null {
  const at = new RegExp(`\\b${key}\\s*:\\s*`, 'g')
  at.lastIndex = from
  const found = at.exec(source)
  if (!found) return null
  let index = at.lastIndex
  let text = ''
  for (;;) {
    LITERAL.lastIndex = index
    const literal = LITERAL.exec(source)
    if (!literal) return text || null
    text += unquote(literal[1] ?? literal[2] ?? literal[3] ?? '')
    index = LITERAL.lastIndex
    const plus = /\s*\+\s*/y
    plus.lastIndex = index
    if (!plus.exec(source)) return text
    index = plus.lastIndex
  }
}

/**
 * The id, name, summary and tags out of a module's `manifest.ts`, and the
 * protocol package it pins out of its `package.json`.
 *
 * Read as text, never run: this is what a person is shown before deciding to
 * install it, so nothing in it may execute. It reads the shape every module
 * here is written in (`export const ID = '…'` and `manifestSchema.parse({ …
 * name: '…', summary: '…', tags: [ … ] })`); a manifest written another way
 * is said to be unreadable here, not guessed at.
 */
export function describeModule(manifest: string, pkg: string | null): Described {
  if (!/kehikot-module-protocol/.test(manifest) || !/\bmanifestSchema\b|\bMANIFEST_KIND\b/.test(manifest)) {
    return { ok: false, why: 'its manifest.ts is not built with kehikot-module-protocol, so it is not a Kehikot module' }
  }
  const constant = /\bexport\s+const\s+ID\s*=\s*['"]([^'"\n]+)['"]/.exec(manifest)?.[1]
  const start = Math.max(0, manifest.search(/\bmanifestSchema\s*\.\s*parse\s*\(|\bMANIFEST\b\s*[:=]/))
  const id = constant ?? stringAt(manifest, 'id', start)
  const name = stringAt(manifest, 'name', start)
  if (!id || !name) return { ok: false, why: 'the id or the name in its manifest.ts could not be read here' }
  if (!MODULE_ID.test(id) || id.startsWith('.')) return { ok: false, why: `its manifest calls it ${JSON.stringify(id.slice(0, 80))}, which is not a module id` }
  if (isReservedId(id)) return { ok: false, why: `its manifest calls it ${id}, and Kehikot keeps that name for itself` }
  const summary = (stringAt(manifest, 'summary', start) ?? '').replace(/\s+/g, ' ').trim()
  const tagList = /\btags\s*:\s*\[([^\]]*)\]/.exec(manifest.slice(start))?.[1] ?? ''
  const tags = [...tagList.matchAll(/['"]([^'"]+)['"]/g)].map((one) => one[1]!).filter((one) => TAG.test(one)).slice(0, 5)

  if (pkg === null) return { ok: false, why: 'it has no package.json, so it cannot be installed' }
  let dependency: unknown
  try {
    const read = JSON.parse(pkg) as { dependencies?: Record<string, unknown>; devDependencies?: Record<string, unknown> }
    dependency = read.dependencies?.['kehikot-module-protocol'] ?? read.devDependencies?.['kehikot-module-protocol']
  } catch {
    return { ok: false, why: 'its package.json is not JSON' }
  }
  if (typeof dependency !== 'string') return { ok: false, why: 'its package.json does not depend on kehikot-module-protocol, so it is not a Kehikot module' }
  /* `…kehikko-protocol.git#v2.6.0`, `^2.6.0`, `2.6.0`: the version it is built with is what it needs.
     The same rule reads each release's need (`moduleReleases.ts`). */
  const pinned = protocolPin(pkg)
  const icon = stringAt(manifest, 'icon', start)
  return {
    ok: true,
    id,
    name: name.slice(0, LIMITS.NAME),
    summary: summary.slice(0, LIMITS.SUMMARY),
    tags,
    ...(icon && isModuleIcon(icon) ? { icon } : {}),
    ...(pinned ? { protocol: pinned } : {}),
  }
}

/* ------------------------------------------------------------------ *
 * Reading a repository with the person's own login
 * ------------------------------------------------------------------ */

/** Where a repository is: which CLI reads it, which host, which path. */
export interface Where {
  tracker: 'github' | 'gitlab'
  host: string
  repo: string
}

/** What the person typed, as a repository on GitHub or a GitLab — `owner/repo` is GitHub. */
export function whereOf(input: string): { ok: true; where: Where } | { ok: false; why: string } {
  const text = input.trim()
  if (text.length > 300) return { ok: false, why: 'That is longer than any repository link.' }
  let spelled = spell(text)
  if (!spelled.ok && spelled.needs === 'tracker' && !/^(?:https?:\/\/|ssh:\/\/|[^/\s]+@)/.test(text)) spelled = spell(text, 'github')
  if (!spelled.ok) {
    return { ok: false, why: spelled.needs ? 'Only a repository on GitHub or a GitLab can be added: a link like https://github.com/owner/repo, or owner/repo.' : spelled.why }
  }
  const host = spelled.host.toLowerCase().replace(/:\d+$/, '')
  if (!HOST.test(host) || !REPO.test(spelled.repo) || spelled.repo.split('/').some((part) => part === '..' || part === '.')) {
    return { ok: false, why: 'That does not look like a repository. Try https://github.com/owner/repo, or owner/repo.' }
  }
  if (spelled.tracker === 'github' && host !== 'github.com') return { ok: false, why: 'Only github.com is read for GitHub repositories.' }
  return { ok: true, where: { tracker: spelled.tracker, host, repo: spelled.repo } }
}

/** What reading the repository found. */
type Read = { ok: true; repo: string; private: boolean; manifest: string | null; pkg: string | null } | { ok: false; why: string }

const READ_TIMEOUT_MS = 30_000

/**
 * The repository's name as its host spells it, whether it is private, and its
 * manifest and package.json — read with `gh api` or `glab api`, as the person.
 * Nothing is cloned and nothing is written.
 */
export async function readRepository(where: Where, run: Runner): Promise<Read> {
  const said = (ran: Ran) => trouble(ran, where.tracker === 'github' ? 'gh' : 'glab', where.host)
  if (where.tracker === 'github') {
    const meta = await run(['gh', 'api', `repos/${where.repo}`], { timeout: READ_TIMEOUT_MS })
    if (meta.code !== 0) return { ok: false, why: said(meta) }
    const info = json(meta.out) as { full_name?: unknown; private?: unknown } | null
    const repo = typeof info?.full_name === 'string' && REPO.test(info.full_name) ? info.full_name : where.repo
    const file = async (path: string) => {
      const ran = await run(['gh', 'api', '-H', 'Accept: application/vnd.github.raw', `repos/${repo}/contents/${path}`], { timeout: READ_TIMEOUT_MS })
      return ran.code === 0 ? ran.out : null
    }
    return { ok: true, repo, private: info?.private === true, ...(await files(file)) }
  }
  const project = encodeURIComponent(where.repo)
  const meta = await run(['glab', 'api', '--hostname', where.host, `projects/${project}`], { timeout: READ_TIMEOUT_MS })
  if (meta.code !== 0) return { ok: false, why: said(meta) }
  const info = json(meta.out) as { path_with_namespace?: unknown; default_branch?: unknown; visibility?: unknown } | null
  const repo = typeof info?.path_with_namespace === 'string' && REPO.test(info.path_with_namespace) ? info.path_with_namespace : where.repo
  const ref = typeof info?.default_branch === 'string' ? info.default_branch : 'HEAD'
  const file = async (path: string) => {
    const ran = await run(
      ['glab', 'api', '--hostname', where.host, `projects/${project}/repository/files/${encodeURIComponent(path)}/raw?ref=${encodeURIComponent(ref)}`],
      { timeout: READ_TIMEOUT_MS },
    )
    return ran.code === 0 ? ran.out : null
  }
  return { ok: true, repo, private: info?.visibility !== 'public', ...(await files(file)) }
}

async function files(read: (path: string) => Promise<string | null>): Promise<{ manifest: string | null; pkg: string | null }> {
  let manifest: string | null = null
  for (const path of MANIFEST_PATHS) {
    manifest = await read(path)
    if (manifest !== null) break
  }
  return { manifest, pkg: manifest === null ? null : await read('package.json') }
}

export function json(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
