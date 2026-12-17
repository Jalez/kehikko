import { NEWS_BEAT_MS, NEWS_GLOBAL_TOPICS, NEWS_MOST_TOPICS, NEWS_PATH, newsEvent, newsTopicMethods, newsTopicsOf } from 'kehikot-module-protocol'

import { hold } from '../../src/shared/grants.ts'
import type { RouteTable } from '../base/routes.ts'
import type { NewsLedger } from './newsLedger.ts'

/**
 * Protocol 2.179.0. `GET /host/news`: the change feed for a module's SERVER, the same news the page hears on
 * `/host/watch`, by topic. A module opens it from its server (`followNews` in `kehikot-module-protocol/serve`) and
 * re-reads a topic when it moved, never on a clock.
 *
 * - **Behind the module's door.** It names itself and a pass it minted (`?module=&pass=`), and the host asks the
 *   module at its registered address whether it minted it (`vouched`, as `/host/server-ask` does), with the launch
 *   secret like every program's read. Nothing is said to a program that is not the module.
 * - **Held to what it declares.** A topic is followed only by a module that may ask one of that topic's methods
 *   (`newsTopicMethods`, through `hold` in `src/shared/grants.ts`); `registry` by any registered module.
 * - **A module's route, not the page's.** It is a read, so it is not in `PAGE_ONLY`; the guard holds it to the launch.
 * - **What it writes**: `event: hello` (the revisions now, `replayed` when it came back with `since`), the missed moves
 *   when replayed, then `event: moved` per topic per burst, and `: beat` every `NEWS_BEAT_MS`. With `once=1` it answers
 *   the hello as JSON and closes: the follower's safety net, one request.
 *
 * `GET /host/news/feeds` says how every open feed stands (what it was sent, how far behind, how often it came back,
 * whether it is stale), for Monitor and for whoever is asked why a module did not hear something.
 */

export const NEWS_ROUTES = {
  news: { method: 'GET', path: NEWS_PATH },
  feeds: { method: 'GET', path: `${NEWS_PATH}/feeds` },
} as const satisfies RouteTable

export interface NewsRouteDeps {
  ledger: NewsLedger
  known(module: string): boolean | Promise<boolean>
  vouched(module: string, pass: string): Promise<boolean>
  may(module: string, capability: string): boolean
  /** The module's manifest, read again: a module that just started may ask before the host read what it declares. */
  reread?(module: string): Promise<boolean>
  /** The project a folder is, by its id here, or null when this host holds none there. */
  projectIdAt(folder: string): number | null
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })

const refused = (refused: 'module' | 'pass' | 'grant' | 'project', error: string, status = 403): Response => json({ ok: false, refused, error }, status)

export const NEWS_SAYS = {
  topics: `Name the topics to follow, comma-separated, at most ${NEWS_MOST_TOPICS}.`,
  module: 'This host has no module registered under that id, so it opens no news feed for it.',
  pass: 'The module at its registered address did not vouch for this feed’s pass, so no news is said to it.',
  project: 'This host holds no project at that folder.',
} as const

/**
 * Why a module may not follow these topics, or null: a topic is held when every method of it is held to what the module
 * declares (`hold`). Its manifest is read once more before refusing (`reread`), for a module that asked before it.
 */
async function held(deps: NewsRouteDeps, module: string, topics: readonly string[]): Promise<string | null> {
  const judge = (): string | null => {
    for (const topic of topics) {
      const methods = newsTopicMethods(topic) ?? []
      if (!methods.length) continue
      const answers = methods.map((method) => hold(method, (capability) => deps.may(module, capability)))
      if (answers.every((answer) => answer.held)) return `${topic}: ${(answers[0] as { why?: string }).why ?? 'not declared'}`
    }
    return null
  }
  const first = judge()
  if (first && deps.reread && (await deps.reread(module).catch(() => false))) return judge()
  return first
}

export function newsDesk(deps: NewsRouteDeps) {
  async function route(request: Request, url: URL): Promise<Response | null> {
    if (url.pathname === NEWS_ROUTES.feeds.path) {
      if (request.method !== 'GET') return json({ ok: false, error: `${NEWS_ROUTES.feeds.path} answers GET.` }, 405)
      return json({ ok: true, boot: deps.ledger.boot, seq: deps.ledger.seq, feeds: deps.ledger.feeds(), reconnects: deps.ledger.reconnects() })
    }
    if (url.pathname !== NEWS_PATH) return null
    if (request.method !== 'GET') return json({ ok: false, error: `${NEWS_PATH} answers GET.` }, 405)
    const query = url.searchParams
    const topics = newsTopicsOf(query.get('topics'))
    if (!topics.length || topics.length > NEWS_MOST_TOPICS) return json({ ok: false, error: NEWS_SAYS.topics }, 400)
    const unknown = topics.filter((topic) => newsTopicMethods(topic) === null)
    if (unknown.length) return json({ ok: false, error: `This host has no news of ${unknown.join(', ')}.` }, 400)
    const module = query.get('module') ?? ''
    const pass = query.get('pass') ?? ''
    if (!(await deps.known(module))) return refused('module', NEWS_SAYS.module)
    if (!(await deps.vouched(module, pass))) return refused('pass', NEWS_SAYS.pass)
    const why = await held(deps, module, topics)
    if (why) return refused('grant', `This module does not declare what it would take to follow ${why}`)
    const global = topics.every((topic) => NEWS_GLOBAL_TOPICS.includes(topic))
    const project = global ? null : deps.projectIdAt(query.get('project') ?? '')
    if (!global && project === null) return refused('project', NEWS_SAYS.project)

    if (query.get('once') === '1') return json(deps.ledger.hello(project, topics))

    const boot = query.get('boot')
    const since = Number(query.get('since'))
    const resume = boot !== null && query.get('since') !== null && Number.isInteger(since) && since >= 0 ? { boot, seq: since } : null
    const encoder = new TextEncoder()
    let close: (() => void) | null = null
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        let open = true
        const write = (text: string): boolean => {
          if (!open) return false
          try {
            controller.enqueue(encoder.encode(text))
            return true
          } catch {
            open = false
            return false
          }
        }
        const end = () => {
          close?.()
          try {
            controller.close()
          } catch {
            /* already closed */
          }
        }
        const { feed, hello, replay } = deps.ledger.open({ module, project, topics, write: (kind, data) => write(newsEvent(kind, data)), end }, resume)
        write(newsEvent('hello', hello))
        deps.ledger.replay(feed, replay)
        const beat = setInterval(() => write(': beat\n\n'), NEWS_BEAT_MS) // kehikot-polling: allow a beat that only writes, so a follower notices a dead host
        ;(beat as { unref?: () => void }).unref?.()
        close = () => {
          open = false
          clearInterval(beat)
          deps.ledger.close(feed)
        }
      },
      cancel() {
        close?.()
      },
    })
    return new Response(body, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' } })
  }

  return { route }
}
