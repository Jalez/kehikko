import type { Runner } from '../git/feedback.ts'
import type { Source } from './sources.ts'

/**
 * What the reading asks of the person's own CLIs (`gh`, `glab`) beside its reads of rows: moved out of `reading.ts`,
 * which holds the reading itself.
 */

/** The person's own token for a host, from their CLI, for one request. Never stored, never sent to a page. */
export async function cliToken(run: Runner, tracker: Source['tracker'], host: string): Promise<string | null> {
  const argv = tracker === 'github' ? ['gh', 'auth', 'token', '--hostname', host] : ['glab', 'config', 'get', 'token', '--host', host]
  const ran = await run(argv)
  const token = ran.code === 0 ? ran.out.trim() : ''
  return token || null
}

/**
 * A GitHub item's description and comments as GitHub renders them (`body_html`), where a private
 * repository's attachments carry their signed addresses. Read through the person's own `gh`, like
 * every other GitHub read.
 */
export async function githubHtml(run: Runner, host: string, repo: string, number: number): Promise<string[] | null> {
  const at = host !== 'github.com' ? ['--hostname', host] : []
  const accept = ['-H', 'Accept: application/vnd.github.html+json']
  const item = await run(['gh', 'api', `repos/${repo}/issues/${number}`, ...accept, '--jq', '.body_html // ""', ...at])
  if (item.code !== 0) return null
  const comments = await run(['gh', 'api', `repos/${repo}/issues/${number}/comments?per_page=100`, ...accept, '--jq', '[.[].body_html // ""]', ...at])
  let more: string[] = []
  try {
    const parsed: unknown = comments.code === 0 ? JSON.parse(comments.out) : []
    if (Array.isArray(parsed)) more = parsed.filter((x): x is string => typeof x === 'string')
  } catch {
    /* the description alone */
  }
  return [item.out, ...more]
}
