/**
 * A private repository's releases, read with the person's own GitHub login.
 *
 * GitHub answers 404 for a private repository's download, the same as for one that is not there, so a
 * ready-built bundle that was up read as "not uploaded yet" and its update waited an hour for it, at every
 * release. Signed out is still asked first (`find` in `moduleBundles.ts`). Only after a 404, and only when the
 * repository itself is not to be seen signed out, is the login used: a public module never needs it.
 *
 * ## The login
 *
 * What `gh auth token` prints, read for the request it is for and let go with it: never kept, written or logged,
 * and sent to `https://api.github.com` alone. GitHub redirects a download to its file host, which gets no login.
 */

export type Get = (url: string, init?: RequestInit) => Promise<Response>

const API = 'https://api.github.com'
const TIMEOUT_MS = 20_000
/** How long a repository seen signed out is taken to be public. */
const PUBLIC_FOR_MS = 10 * 60_000

export interface Asked {
  timeoutMs: number
  signal?: AbortSignal
  method?: 'HEAD'
  /** Sent to GitHub's API only, whatever it redirects to. */
  login?: string
  accept?: string
}

/** An address is fetched only over HTTPS, every hop: a redirect to anything else is refused. */
export async function getHttps(get: Get, url: string, { timeoutMs, signal, method, login, accept }: Asked): Promise<Response> {
  let at = url
  for (let hop = 0; hop < 6; hop++) {
    if (!at.startsWith('https://')) throw new Error(`${at.split('?')[0]} is not HTTPS, so it was not fetched.`)
    const headers = login && new URL(at).origin === API ? { Authorization: `Bearer ${login}`, Accept: accept ?? 'application/vnd.github+json' } : undefined
    const response = await get(at, {
      redirect: 'manual',
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
      ...(method ? { method } : {}),
      ...(headers ? { headers } : {}),
    })
    if (response.status >= 300 && response.status < 400 && response.headers.get('location')) {
      at = new URL(response.headers.get('location')!, at).href
      await response.body?.cancel()
      continue
    }
    return response
  }
  throw new Error(`${url} redirected too many times.`)
}

/**
 * What a release found with no file signed out is: `none`, it has none (yet); `unreadable`, its repository is
 * private and there is no login here that reads it, so nothing is known and waiting tells nothing; or the file's
 * address on GitHub's API and what its `.sha256` says.
 */
export type Looked = 'none' | 'unreadable' | { url: string; sum: string }

export function privateReleases(get: Get, login: (() => Promise<string | null>) | undefined, now: () => number) {
  const seen = new Map<string, number>()

  async function isPublic(repo: string, signal?: AbortSignal): Promise<boolean> {
    const at = seen.get(repo)
    if (at !== undefined && now() - at < PUBLIC_FOR_MS) return true
    const response = await getHttps(get, `https://github.com/${repo}`, { timeoutMs: TIMEOUT_MS, signal, method: 'HEAD' })
    await response.body?.cancel()
    if (response.ok) seen.set(repo, now())
    else if (response.status !== 404) throw new Error(`GitHub answered ${response.status}.`)
    return response.ok
  }

  /** GitHub's answer with the login, or null when the login does not read it. Its rate limit, a 403 too, is a failure to try again. */
  async function signedIn(url: string, token: string, signal?: AbortSignal, accept?: string): Promise<Response | null> {
    const response = await getHttps(get, url, { timeoutMs: TIMEOUT_MS, signal, login: token, accept })
    if (response.ok) return response
    await response.body?.cancel()
    const limited = response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after')
    if ([401, 403, 404].includes(response.status) && !limited) return null
    throw new Error(`GitHub answered ${response.status}.`)
  }

  /** What a 404 with the login means: there is none, or the login does not read the repository. GitHub says 404 to both. */
  async function missing(repo: string, token: string, signal?: AbortSignal): Promise<'none' | 'unreadable'> {
    const repository = await signedIn(`${API}/repos/${repo}`, token, signal)
    await repository?.body?.cancel()
    return repository ? 'none' : 'unreadable'
  }

  async function look(repo: string, tag: string, file: string, signal?: AbortSignal): Promise<Looked> {
    if (!login || (await isPublic(repo, signal))) return 'none'
    const token = await login()
    if (!token) return 'unreadable'
    const release = await signedIn(`${API}/repos/${repo}/releases/tags/${tag}`, token, signal)
    if (!release) return missing(repo, token, signal)
    const { assets } = (await release.json()) as { assets?: { name?: unknown; state?: unknown; url?: unknown }[] }
    const urlOf = (name: string) => {
      const url = assets?.find((one) => one.name === name && one.state === 'uploaded')?.url
      return typeof url === 'string' && url.startsWith(`${API}/`) ? url : null
    }
    const [url, sumUrl] = [urlOf(file), urlOf(`${file}.sha256`)]
    if (!url || !sumUrl) return 'none'
    const sum = await signedIn(sumUrl, token, signal, 'application/octet-stream')
    return sum ? { url, sum: (await sum.text()).slice(0, 1024) } : 'unreadable'
  }

  /** A release's `package.json`, found with none signed out: its text, or as `look` says it. */
  async function packageOf(repo: string, tag: string): Promise<'none' | 'unreadable' | { text: string }> {
    if (!login || (await isPublic(repo))) return 'none'
    const token = await login()
    if (!token) return 'unreadable'
    const file = await signedIn(`${API}/repos/${repo}/contents/package.json?ref=${tag}`, token, undefined, 'application/vnd.github.raw+json')
    return file ? { text: await file.text() } : missing(repo, token)
  }

  /** How a file's address is asked for: one on GitHub's API with the login, read now; any other signed out. */
  async function asFile(url: string): Promise<Pick<Asked, 'login' | 'accept'>> {
    const token = url.startsWith(`${API}/`) ? await login?.() : null
    return token ? { login: token, accept: 'application/octet-stream' } : {}
  }

  return { look, packageOf, asFile }
}
