import { readFileSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { LIMITS, type TrafficAccount, type TrafficAllowance, type TrafficBudget } from 'kehikot-module-protocol'

import type { Ran, Runner } from './feedback.ts'
import type { Stats } from './github.ts'
import { afterBurst } from '../base/atOnce.ts'
import { LastWritten } from '../base/quietWrites.ts'
import { because } from '../base/traffic.ts'
import { leastLeft } from './githubPace.ts'
import {
  SHARE, NEAR, READ_EVERY_MS, WATCHED_MS, SLOWED_MS, SLOWED_MAX_MS, HELD_MAX_MS, WINDOW_MS, type Resource, type Limit, type Spend, type Backoff, type Decision, urgencyNow, shareOf, floorOf, clock,
  LIMIT_SAID, number, rolled, current, decide, cap, int, parseRateLimit, splitIncluded, githubHeaders,
  gitlabHeaders, type Call, flagValue, classify, withInclude, withCost, graphqlLimited, takeCost,
} from './githubLimits.ts'
export {
  SHARE, FLOOR, NEAR, READ_EVERY_MS, WATCHED_MS, ASSUMED_LIMIT, SLOWED_MS, SLOWED_MAX_MS, HELD_MAX_MS,
  type Resource, type Urgency, type Limit, type Spend, type Backoff, type Decision, pressed, urgencyNow,
  pressedRequest, shareOf, floorOf, clock, LIMIT_SAID, number, rolled, decide, cap, parseRateLimit,
  splitIncluded, githubHeaders, gitlabHeaders, type Call, classify, withInclude, withCost,
  graphqlLimited, takeCost,
} from './githubLimits.ts'

/* ------------------------------------------------------------------------ *
 * The account.
 * ------------------------------------------------------------------------ */

export interface AccountDeps {
  /** The runner every `gh` call would otherwise go through; tests stub it. */
  run: Runner
  now?(): number
  /** Kehikot's share of each limit as a fraction (the person's setting); `SHARE` when absent. */
  share?(): number
  /** Where the share spent and any wait are kept between runs. */
  file?: string
  log?(line: string): void
  /** A call that was held, with the sentence, for the record of traffic. */
  held?(argv: readonly string[], why: string): void
}

interface Known {
  login: string | null
  core: Limit | null
  graphql: Limit | null
  /** When the numbers were last learned. */
  at: number | null
  /** Whether `gh` is signed in to github.com: null until a read says. */
  signedIn: boolean | null
}

interface Kept {
  spend: Record<Resource, Spend>
  backoff: Backoff | null
  /** How many secondary limits in a row, for the doubling wait. */
  slowed: number
}

const isSpend = (value: unknown): value is Spend =>
  !!value && typeof value === 'object' && typeof (value as Spend).used === 'number' && typeof (value as Spend).started === 'number'

/** What the spend file was last written with: the same again is not written (`quietWrites.ts`). */
const lastWritten = new LastWritten()

/** Writes what was spent beside the file and moves it over, off the loop, only when it changed. Never throws: a failure is said. */
async function keepSpend(file: string, text: string, log: AccountDeps['log']): Promise<void> {
  if (!lastWritten.changed(file, text)) return
  try {
    await mkdir(dirname(file), { recursive: true })
    const tmp = `${file}.writing-${process.pid}`
    await writeFile(tmp, text)
    await rename(tmp, file)
  } catch (error) {
    lastWritten.forget(file)
    log?.(`github account: could not keep what it spent: ${(error as Error).message}`)
  }
}

/*
 * What was spent, kept on disk without holding the loop (#625): written once after a burst of charges (`afterBurst`),
 * never on each. `written` resolves when what was spent so far is on disk (the calls that charge do not wait for it).
 */
function spendWriter(file: string | undefined, text: () => string, log: AccountDeps['log']) {
  const writer = afterBurst(() => keepSpend(file!, text(), log))
  return {
    persist: (): void => {
      if (file) writer.soon()
    },
    written: (): Promise<void> => writer.done(),
  }
}

export function githubAccount(deps: AccountDeps) {
  const now = deps.now ?? Date.now
  const known: Known = { login: null, core: null, graphql: null, at: null, signedIn: null }
  const gitlab: { login: string | null; core: Limit | null; at: number | null } = { login: null, core: null, at: null }
  const fresh = (): Spend => ({ used: 0, reset: null, started: now() })
  const kept: Kept = { spend: { core: fresh(), graphql: fresh() }, backoff: null, slowed: 0 }
  let readAt = 0
  let reading: Promise<void> | null = null
  let watchedAt = 0

  if (deps.file) {
    try {
      const file = JSON.parse(readFileSync(deps.file, 'utf8')) as Partial<Kept>
      if (isSpend(file.spend?.core)) kept.spend.core = file.spend.core
      if (isSpend(file.spend?.graphql)) kept.spend.graphql = file.spend.graphql
      const backoff = file.backoff
      if (backoff && typeof backoff.until === 'number' && typeof backoff.why === 'string' && ['core', 'graphql', 'all'].includes(backoff.resource)) {
        kept.backoff = { resource: backoff.resource, until: Math.min(backoff.until, now() + HELD_MAX_MS), why: backoff.why.slice(0, LIMITS.REASON) }
      }
      if (typeof file.slowed === 'number') kept.slowed = Math.max(0, Math.min(10, Math.floor(file.slowed)))
    } catch {
      /* No file yet, or not one to use. */
    }
  }

  const { persist, written } = spendWriter(deps.file, () => JSON.stringify(kept), deps.log)

  const shareNow = (): number => {
    try {
      const share = deps.share?.()
      return typeof share === 'number' && share > 0 && share < 1 ? share : SHARE
    } catch {
      return SHARE
    }
  }

  const spendOf = (resource: Resource): Spend => {
    const was = kept.spend[resource]
    const next = rolled(was, known[resource], now())
    if (next !== was) kept.spend[resource] = next
    return next
  }

  function charge(resource: Resource, cost: number): void {
    if (cost === 0) return
    const spend = spendOf(resource)
    kept.spend[resource] = { ...spend, used: Math.max(0, spend.used + cost) }
    /* Until GitHub says again, the account has that much less left. */
    const limit = known[resource]
    if (limit) known[resource] = { ...limit, used: Math.max(0, limit.used + cost), remaining: Math.max(0, limit.remaining - cost) }
    persist()
  }

  function learned(resource: string, limit: Limit): void {
    if (resource !== 'core' && resource !== 'graphql') return
    known[resource] = leastLeft(known[resource], limit, now())
    known.at = now()
    known.signedIn = true
    spendOf(resource)
  }

  function wait(backoff: Backoff): void {
    const at = now()
    kept.backoff = { ...backoff, until: Math.min(backoff.until, at + HELD_MAX_MS) }
    persist()
  }

  /** The account's limits and login, read for free. Shared by whoever asks while it runs. */
  function read(): Promise<void> {
    if (reading) return reading
    readAt = now()
    reading = because('your GitHub limits (free to read)', async () => {
      const ran = await deps.run(['gh', 'api', 'rate_limit'], { timeout: 10_000 }).catch((): Ran => ({ code: null, out: '', err: '', missing: true }))
      if (ran.code === 0) {
        const limits = parseRateLimit(ran.out)
        if (limits) {
          if (limits.core) learned('core', limits.core)
          if (limits.graphql) learned('graphql', limits.graphql)
        }
        if (!known.login) {
          const user = await deps.run(['gh', 'config', 'get', 'user', '-h', 'github.com'], { timeout: 5_000 }).catch(() => null)
          const login = user?.code === 0 ? user.out.trim() : ''
          if (/^[A-Za-z0-9-]{1,39}$/.test(login)) known.login = login
        }
        return
      }
      if (ran.missing || ran.code === 4 || /auth login|not logged in|no oauth token|authentication/i.test(`${ran.err}\n${ran.out}`)) {
        known.signedIn = false
        known.core = null
        known.graphql = null
        known.login = null
      }
    }).finally(() => {
      reading = null
    })
    return reading
  }

  const due = (): boolean => now() - readAt >= READ_EVERY_MS

  /** Whether this limit is close enough to the floor, or stale enough, to be read every minute. */
  function near(resource: Resource): boolean {
    const limit = known[resource]
    if (!limit) return known.signedIn !== false
    if (limit.reset !== null && limit.reset <= now()) return true
    return limit.remaining < NEAR * floorOf(limit.limit)
  }

  /** Read the account's limits if a minute has passed since the last read. */
  async function refreshIfDue(): Promise<void> {
    if (due()) await read()
    else if (reading) await reading
  }

  /** What GitHub said about a limit, in a run's output or error. */
  function heard(call: Call, ran: Ran, said: ReturnType<typeof splitIncluded>): void {
    const at = now()
    const fromErr = /HTTP (\d{3})/.exec(ran.err)?.[1]
    const status = said?.status ?? (fromErr ? Number(fromErr) : null)
    const failed = ran.code !== 0 || (status !== null && status >= 400)
    /* What an answer that came back fine says is the person's data (an issue may be titled anything): only a failure's words are read. */
    const text = failed ? `${ran.err}\n${said ? said.body : ran.out}` : ''
    const body = said ? said.body : ran.out
    const headers = said?.headers ?? new Map<string, string>()
    const retry = int(headers.get('retry-after'))
    const remaining = headers.get('x-ratelimit-remaining')
    const resource: Resource = headers.get('x-ratelimit-resource') === 'graphql' ? 'graphql' : headers.get('x-ratelimit-resource') === 'core' ? 'core' : (call.resource ?? 'core')
    const secondary = /secondary rate limit|abuse detection/i.test(text)
    const refused = status === 403 || status === 429
    if (refused && retry !== null) return slowDown(at + retry * 1000)
    if ((refused && remaining === '0') || (!secondary && /API rate limit (?:already )?exceeded/i.test(text)) || (call.graphql && graphqlLimited(body))) {
      const reset = known[resource]?.reset
      const until = reset && reset > at ? reset : at + SLOWED_MS
      wait({ resource, until, why: `${cap(LIMIT_SAID[resource])} is used up until ${clock(until)}; Kehikot waits` })
      void read().catch(() => {})
      return
    }
    if (secondary || status === 429) return slowDown(null)
    if (ran.code === 0 && kept.slowed) {
      kept.slowed = 0
      persist()
    }
  }

  function slowDown(until: number | null): void {
    const at = now()
    kept.slowed = Math.min(10, kept.slowed + 1)
    const end = until ?? at + Math.min(SLOWED_MAX_MS, SLOWED_MS * 2 ** (kept.slowed - 1))
    wait({ resource: 'all', until: end, why: `GitHub asked Kehikot to slow down; it waits until ${clock(end)}` })
  }

  /** A run of `glab api` with its headers: GitLab's limit, noted; the output as it would have been. */
  async function viaGitlab(call: Call, argv: string[], options: Parameters<Runner>[1]): Promise<Ran> {
    if (!call.include) return deps.run(argv, options)
    const host = flagValue(argv, ['--hostname']) ?? 'gitlab.com'
    if (host !== 'gitlab.com') return deps.run(argv, options)
    const ran = await deps.run(withInclude(argv), options)
    const said = splitIncluded(ran.out)
    if (!said) return ran
    const limit = gitlabHeaders(said.headers)
    if (limit) {
      gitlab.core = limit
      gitlab.at = now()
    }
    if (said.status === 200 && argv.includes('user')) {
      try {
        const name = (JSON.parse(said.body) as { username?: unknown }).username
        if (typeof name === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(name)) gitlab.login = name
      } catch {
        /* Not the user. */
      }
    }
    return { ...ran, out: said.body.trim() }
  }

  /**
   * The runner to give every caller of `gh`: anything that is not a counted call to github.com goes
   * straight through; a counted one is decided on, charged, asked with its headers and read.
   */
  const run: Runner = async (argv, options) => {
    const call = classify(argv)
    if (!call) return deps.run(argv, options)
    if (call.forge === 'gitlab') return viaGitlab(call, argv, options)
    if (!call.resource) return deps.run(argv, options)
    const resource = call.resource
    if (known.signedIn === null || near(resource) || (kept.backoff && now() >= kept.backoff.until)) await refreshIfDue().catch(() => {})
    if (kept.backoff && now() >= kept.backoff.until) {
      kept.backoff = null
      persist()
    }
    /* Not signed in: this is not the person's account, and gh will say so itself. */
    if (known.signedIn === false) return deps.run(argv, options)

    const decided = decide({ resource, urgency: call.write ? 'write' : urgencyNow(), now: now(), limit: known[resource], spend: spendOf(resource), backoff: kept.backoff, share: shareNow() })
    if (!decided.go) {
      deps.held?.(argv, decided.why)
      return { code: 1, out: '', err: decided.why, held: true }
    }

    charge(resource, 1)
    const costed = call.graphql && !call.write ? withCost(argv) : null
    const asked = call.include ? withInclude(costed ?? argv) : (costed ?? argv)
    const ran = await deps.run(asked, options)
    if (ran.missing) {
      charge(resource, -1)
      return ran
    }
    const said = call.include ? splitIncluded(ran.out) : null
    /* A conditional request GitHub answered 304 (nothing changed since the ETag) costs nothing against the limit, so nothing against the share. */
    if (/^HTTP\/[\d.]+ 304\b/.test(said ? `HTTP/1.1 ${said.status}` : ran.out)) charge(resource, -1)
    if (said) {
      const limit = githubHeaders(said.headers)
      if (limit) learned(limit.resource, limit.limit)
    }
    heard(call, ran, said)
    let body = said ? said.body.trim() : ran.out
    if (costed) {
      const taken = takeCost(body)
      body = taken.body
      if (taken.cost !== null && taken.cost !== 1) charge(resource, taken.cost - 1)
    }
    if (!known.login && said?.status === 200 && argv.includes('user') && !call.graphql) {
      try {
        const login = (JSON.parse(body) as { login?: unknown }).login
        if (typeof login === 'string' && /^[A-Za-z0-9-]{1,39}$/.test(login)) known.login = login
      } catch {
        /* Not the user. */
      }
    }
    return body === ran.out ? ran : { ...ran, out: body }
  }

  /** A Monitor is reading traffic: keep the account's numbers no older than a minute while it does. */
  function watch(): void {
    watchedAt = now()
    void refreshIfDue().catch(() => {})
  }

  const watched = (): boolean => now() - watchedAt < WATCHED_MS

  function allowance(resource: Resource): TrafficAllowance | null {
    const limit = current(known[resource], now())
    if (!limit) return null
    return {
      limit: limit.limit,
      used: limit.used,
      remaining: limit.remaining,
      resets: limit.reset,
      share: { limit: shareOf(limit.limit, shareNow()), used: spendOf(resource).used },
      floor: floorOf(limit.limit),
    }
  }

  /** The account as `traffic.read` says it (protocol 2.24.0), or null when gh is not signed in or nothing is known yet. */
  function account(): TrafficAccount | null {
    if (known.signedIn === false) return null
    if (known.at === null && !kept.backoff) return null
    const at = now()
    let paused: Extract<Decision, { go: false }> | null = null
    for (const resource of ['core', 'graphql'] as const) {
      const said = decide({ resource, urgency: 'background', now: at, limit: known[resource], spend: spendOf(resource), backoff: kept.backoff, share: shareNow() })
      if (!said.go) {
        paused = said
        break
      }
    }
    return {
      login: known.login,
      core: allowance('core'),
      graphql: allowance('graphql'),
      paused: paused !== null,
      why: paused?.why ?? '',
      until: paused?.until ?? null,
      at: known.at,
    }
  }

  /** GitLab's limit as the headers of its answers said it, or null when none was seen this hour. */
  function gitlabAccount(): TrafficAccount | null {
    const limit = current(gitlab.core, now())
    if (!limit || gitlab.at === null || now() - gitlab.at > WINDOW_MS) return null
    return {
      login: gitlab.login,
      core: { limit: limit.limit, used: limit.used, remaining: limit.remaining, resets: limit.reset, share: null, floor: null },
      graphql: null,
      paused: false,
      why: '',
      until: null,
      at: gitlab.at,
    }
  }

  return { run, graphql: () => ({ signedIn: known.signedIn, limit: current(known.graphql, now()), spend: spendOf('graphql'), backoff: kept.backoff, share: shareNow(), now: now() }), watch, watched, read, refreshIfDue, account, gitlabAccount, written }
}

export type GitHubAccount = ReturnType<typeof githubAccount>

/* ------------------------------------------------------------------------ *
 * The budgets as `traffic.read` lists them.
 * ------------------------------------------------------------------------ */

/** The gateway's budget for reading GitHub without an account (`github.ts`), as one row. */
export function anonymousBudget(said: Stats & { spent: number; budget: number; frees: number | null }): TrafficBudget {
  return {
    name: 'GitHub without an account',
    used: said.spent,
    limit: said.budget,
    left: Math.max(0, said.budget - said.spent),
    resets: said.frees,
    note: "Kehikot's own hourly budget for reading GitHub when gh isn't signed in.",
  }
}

/**
 * `budgets`, the list a reader before protocol 2.24.0 shows: Kehikot's share of each of the
 * account's limits, with what the account has left in the note, and the budget without an account
 * only when it was used this hour or there is no account to show.
 */
export function budgetRows(account: TrafficAccount | null, anonymous: TrafficBudget): TrafficBudget[] {
  const rows: TrafficBudget[] = []
  const who = account?.login ? `GitHub as ${account.login}` : 'your GitHub account'
  for (const [key, label] of [['core', ''], ['graphql', ' (GraphQL points)']] as const) {
    const limit = account?.[key]
    if (!limit?.share) continue
    rows.push({
      name: `Kehikot's share of ${who}${label}`,
      used: limit.share.used,
      limit: limit.share.limit,
      left: Math.max(0, limit.share.limit - limit.share.used),
      resets: limit.resets,
      note: `The account has ${number(limit.remaining)} of ${number(limit.limit)} left this hour, shared with your own gh, CI and other apps.${account?.paused ? ` Paused: ${account.why}.` : ''}`.slice(0, LIMITS.REASON),
    })
  }
  if (anonymous.used > 0 || !rows.length) rows.push(anonymous)
  return rows
}
