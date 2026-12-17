import { closeSync, constants, lstatSync, openSync, readFileSync, realpathSync, writeSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import { helloSchema, type ConnectedApp } from '../../src/shared/connect.ts'
import { projectWritable, refusedSaid } from '../base/projectRoot.ts'
import { QUIET_ENV } from '../base/quietEnv.ts'
import { sayList, type DeliverDeps } from './deliver.ts'
import { MADE_CHOICES, madeAppOf } from './madeByAgents.ts'

/**
 * An app connected by an agent (`connect_app`, `docs/kehikot-connector.md` §1.3 and §3).
 *
 * The key goes from where it is made straight into the app's env file and nowhere else: never in an answer, a log
 * line or an error. So everything that can refuse is checked before there is a key, and an app whose key could not be
 * written is taken back. The file is one in the project, by its real path, that git ignores; what it holds is kept.
 *
 * A new key for an app that has one, and a revoke, stay the person's: an app of the same name in the project, or a
 * file that already holds a key, is refused. The person sees each app made this way in the Inbox, with Revoke.
 */

/** What the app's sender reads from its environment. */
export const CONNECT_ENV = { url: 'KEHIKOT_CONNECT_URL', key: 'KEHIKOT_CONNECT_KEY' } as const
const HELD = new RegExp(`^\\s*(?:export\\s+)?(?:${CONNECT_ENV.url}|${CONNECT_ENV.key})\\s*=`, 'm')
/** The names an env file goes by: two lines of text are put in nothing else. */
const ENV_FILE = /^(?:\.env(?:\..+)?|.+\.env|\.dev\.vars)$/

export interface ConnectAppDeps extends DeliverDeps {
  /** Where an app on this machine reaches this host. */
  address(): string
}

export interface ConnectAppAsk {
  name?: unknown
  kinds?: unknown
  envFile?: unknown
}

export type AppConnected = { ok: true; app: ConnectedApp; file: string } | { ok: false; why: string }

const no = (why: string) => ({ ok: false, why: `${why} Nothing was connected.` }) as const

/** The env file asked for: its real path, and its path in the project. Or why it cannot be. */
function fileAsked(root: string, asked: unknown): { path: string; file: string } | string {
  if (typeof asked !== 'string' || !asked.trim() || asked.length > 500 || /\p{C}/u.test(asked)) return 'envFile is the app’s env file in this project, like .env.local.'
  const at = resolve(root, asked.trim())
  if (!ENV_FILE.test(basename(at))) return 'envFile must be an env file by its name (.env, .env.local, app.env or .dev.vars).'
  let path: string
  let file: string
  try {
    path = join(realpathSync(dirname(at)), basename(at))
    file = relative(realpathSync(root), path)
  } catch {
    return 'The folder envFile is in is not there.'
  }
  if (isAbsolute(file) || file.split(sep).some((part) => part === '..' || part === '.git')) return 'envFile must be inside this project.'
  const there = lstatSync(path, { throwIfNoEntry: false })
  if (there && !there.isFile()) return `${file} is not a plain file (a link is not followed).`
  return { path, file }
}

/** Whether git ignores the file: no for one it tracks, and no where there is no repository to say. */
async function ignored(root: string, path: string): Promise<boolean> {
  const ran = Bun.spawn(['git', '-C', root, 'check-ignore', '-q', '--', path], { env: QUIET_ENV, stdout: 'ignore', stderr: 'ignore', stdin: 'ignore', timeout: 10_000 })
  return (await ran.exited) === 0
}

/** The two lines put at the end of the file, which is made for its owner alone when it is not there. Never through a link. */
function writeKey(path: string, held: string, address: string, token: string): void {
  const fd = openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW, 0o600)
  try {
    writeSync(fd, `${held && !held.endsWith('\n') ? '\n' : ''}${CONNECT_ENV.url}=${address}\n${CONNECT_ENV.key}=${token}\n`)
  } finally {
    closeSync(fd)
  }
}

const textOf = (path: string): string => (lstatSync(path, { throwIfNoEntry: false }) ? readFileSync(path, 'utf8') : '')

/** One app connected to a project for an agent, its key written into its env file. `by` is who asked, as a person reads it. */
export async function connectApp(deps: ConnectAppDeps, project: { id: number; name: string; path: string }, ask: ConnectAppAsk, by: string): Promise<AppConnected> {
  const name = typeof ask.name === 'string' ? ask.name.trim() : ''
  const hello = helloSchema.safeParse({ name, kinds: ask.kinds })
  if (!hello.success) {
    const issue = hello.error.issues[0]!
    return no(`${issue.path.join('.')}: ${issue.message}.`)
  }
  if (!hello.data.kinds.length) return no('kinds says what the app sends: at least one.')
  if (!projectWritable(project.path)) return no(refusedSaid(project.path))
  const asked = fileAsked(project.path, ask.envFile)
  if (typeof asked === 'string') return no(asked)
  const { path, file } = asked
  if (!(await ignored(project.path, path))) return no(`Git does not ignore ${file}, so a key in it could be committed. Ignore it first, or name a file that is ignored.`)

  /* From here on nothing waits, so two calls at once cannot both pass. */
  const same = deps.store.apps().find((one) => one.projects[0] === project.id && one.name.toLowerCase() === name.toLowerCase())
  if (same) return no(`${same.name} is connected to ${project.name} already (${same.id}). A new key for it is the person’s, in Settings › Connected apps.`)
  let made: ConnectedApp | null = null
  try {
    const held = textOf(path)
    if (HELD.test(held)) return no(`${file} already holds ${CONNECT_ENV.url} or ${CONNECT_ENV.key}. A new key is the person’s, in Settings › Connected apps; if that app is gone, take those lines out first.`)
    const { app, token } = deps.store.add(name, [project.id])
    made = app
    writeKey(path, held, deps.address(), token)
  } catch (error) {
    if (made) deps.store.revoke(made.id)
    return no(`${file} could not be written (${(error as NodeJS.ErrnoException).code ?? 'error'}).`)
  }
  deps.store.hello(made.id, hello.data)
  deps.store.noteMade(made.id, by, file)
  sayList(deps, project.id)
  return { ok: true, app: deps.store.app(made.id)!, file }
}

/** An app gone: its key stops at once, and every list it had lines in is said again without them. */
export function revokeApp(deps: DeliverDeps, id: string): void {
  const home = deps.store.app(id)?.projects[0]
  const had = new Set([...deps.store.projectsWithItems(), ...(home === undefined ? [] : [home])])
  deps.store.revoke(id)
  had.forEach((project) => sayList(deps, project))
}

/** The person's answer on the Inbox line of an app an agent connected. */
export function answerMade(deps: DeliverDeps, item: string, text: string): { ok: true; said: string } | { ok: false; why: string } {
  const id = madeAppOf(item)
  const app = id !== null && deps.store.made().some((one) => one.app === id) ? deps.store.app(id) : null
  if (!app) return { ok: false, why: 'That was answered already, or the app is gone. Nothing was changed.' }
  if (text === MADE_CHOICES.yes) {
    revokeApp(deps, app.id)
    return { ok: true, said: `${app.name} is revoked: its key stopped working.` }
  }
  if (text !== MADE_CHOICES.no) return { ok: false, why: `Press “${MADE_CHOICES.yes}” or “${MADE_CHOICES.no}”.` }
  deps.store.endMade(app.id)
  if (app.projects[0] !== undefined) sayList(deps, app.projects[0])
  return { ok: true, said: `${app.name} stays connected.` }
}
