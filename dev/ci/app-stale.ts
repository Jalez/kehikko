/**
 * Is the app behind the host? `bun dev/ci/app-stale.ts` (start-app-release.yml, on every push to main).
 *
 * The app is released from Jalez/kehikko-desktop (auto-release.yml), started either by this repository's push
 * (start-app-release.yml, which needs a token) or by the desktop's schedule, which GitHub drops: it fired 3
 * times in ~24 h on 13-14 Dec, and nothing released after v0.13.1 though #603, #852 and #860 merged. This needs
 * no token and no schedule. It reads the newest app release ("Built from Jalez/kehikko@<sha>"), the pull
 * requests merged to main since that commit, and their `## Release note` kinds. When a merge that is not
 * `Kind: none`, or one that raised the protocol pin (a chore, but modules are held for it, and the desktop releases an
 * app for it alone), has waited longer than STALE_HOURS, it opens (or comments on) ONE issue "The app is behind main"
 * (label `app-stale`), saying what waits and how to release it; once nothing waits, it closes it.
 *
 * `behind` is pure, tested in test/app-stale.test.ts. GH_TOKEN with issues: write here, read elsewhere.
 */

export interface Merged {
  number: number
  title: string
  mergedAt: string
  body: string
  /** The protocol main pinned once this was merged; left out or null when not read. */
  pin?: string | null
}

/** A merge that waits, and why: its release note's kind, or the protocol pin it raised. */
export type Waiting = Merged & { why: string }

export const STALE_HOURS = 1

/** The kind a pull request's release note says, or null when it says none or nothing. */
export function kindOf(body: string): 'breaking' | 'feature' | 'fix' | null {
  const section = /##\s*Release note\b([\s\S]*?)(?:\n##\s|$)/i.exec(body)?.[1] ?? ''
  const kind = /Kind:\s*(breaking|feature|fix|none)\b/i.exec(section)?.[1]?.toLowerCase()
  return kind === 'breaking' || kind === 'feature' || kind === 'fix' ? kind : null
}

/** The protocol version a package.json pins by tag (`…#v2.190.0`), or null when it pins none that way. */
export function pinOf(pkg: string): string | null {
  try {
    const spec = (JSON.parse(pkg) as { dependencies?: Record<string, string> }).dependencies?.['kehikot-module-protocol']
    return /#v(\d+\.\d+\.\d+)$/.exec(spec ?? '')?.[1] ?? null
  } catch {
    return null
  }
}

const newer = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) > 0

/**
 * What waits for a release, and since when; `stale` once the oldest has waited longer than STALE_HOURS.
 * A merge that raised the protocol pin above `released`, the released app's, waits whatever its kind: modules that
 * need that protocol are held until an app speaks it. A pin main has since put back holds nothing.
 */
export function behind(merged: Merged[], now: Date, hours = STALE_HOURS, released: string | null = null): { waiting: Waiting[]; since: string | null; stale: boolean } {
  const sorted = [...merged].sort((a, b) => a.mergedAt.localeCompare(b.mergedAt))
  const last = sorted.at(-1)?.pin
  const ahead = !!released && !!last && newer(last, released)
  let highest = released
  const waiting: Waiting[] = []
  for (const m of sorted) {
    const raised = ahead && !!m.pin && !!highest && newer(m.pin, highest)
    if (raised) highest = m.pin ?? highest
    const why = kindOf(m.body) ?? (raised ? `protocol pin ${m.pin}` : null)
    if (why) waiting.push({ ...m, why })
  }
  const since = waiting[0]?.mergedAt ?? null
  return { waiting, since, stale: since !== null && now.getTime() - Date.parse(since) > hours * 3_600_000 }
}

function gh(args: string[]): string {
  const run = Bun.spawnSync(['gh', ...args], { stdout: 'pipe', stderr: 'pipe', env: process.env })
  if (run.exitCode !== 0) throw new Error(`gh ${args.slice(0, 3).join(' ')}: ${run.stderr.toString().trim()}`)
  return run.stdout.toString()
}

const TITLE = 'The app is behind main'

if (import.meta.main) {
  const repo = process.env.GITHUB_REPOSITORY ?? 'Jalez/kehikko'
  const desktop = process.env.DESKTOP_REPO ?? 'Jalez/kehikko-desktop'
  const dry = process.env.DRY === '1'
  const release = JSON.parse(gh(['api', `repos/${desktop}/releases/latest`])) as { tag_name: string; published_at: string; body: string; html_url: string }
  const built = new RegExp(`${repo.replace('/', '\\/')}(?:/commit/|@)([0-9a-f]{7,40})`).exec(release.body ?? '')?.[1]
  if (!built) {
    console.log(`::warning::${release.tag_name} does not say which ${repo} commit it was built from; not checked.`)
    process.exit(0)
  }
  const compare = JSON.parse(gh(['api', `repos/${repo}/compare/${built}...main?per_page=250`])) as { commits: { sha: string }[] }
  const numbers = new Set<number>()
  for (const c of compare.commits) for (const pr of JSON.parse(gh(['api', `repos/${repo}/commits/${c.sha}/pulls`])) as { number: number; merged_at: string | null }[]) if (pr.merged_at) numbers.add(pr.number)
  const pinAt = (ref: string) => pinOf(gh(['api', `repos/${repo}/contents/package.json?ref=${ref}`, '-H', 'accept: application/vnd.github.raw']))
  const released = pinAt(built)
  const pinned = pinAt('main')
  if (!released || !pinned) console.log(`::warning::The protocol pin of ${released ? 'main' : built.slice(0, 8)} is not a version tag; only release notes are checked.`)
  const raised = !!released && !!pinned && newer(pinned, released)
  const merged: Merged[] = [...numbers].map((n) => {
    const pr = JSON.parse(gh(['api', `repos/${repo}/pulls/${n}`])) as { number: number; title: string; merged_at: string; merge_commit_sha: string; body: string | null }
    return { number: pr.number, title: pr.title, mergedAt: pr.merged_at, body: pr.body ?? '', pin: raised ? pinAt(pr.merge_commit_sha) : null }
  })
  // With no token nothing starts a release by itself: say so as soon as anything waits, not after an hour.
  const tokenless = process.env.HAS_RELEASE_TOKEN === 'false'
  const state = behind(merged, new Date(), tokenless ? 0 : STALE_HOURS, released)
  const issues = JSON.parse(gh(['issue', 'list', '--repo', repo, '--state', 'open', '--label', 'app-stale', '--json', 'number,title'])) as { number: number; title: string }[]
  const open = issues.find((i) => i.title === TITLE)
  const list = state.waiting.map((m) => `- #${m.number} (${m.why}, merged ${m.mergedAt}): ${m.title}`).join('\n')
  console.log(`${release.tag_name} was built from ${built.slice(0, 8)}; ${state.waiting.length} merge(s) wait${state.since ? ` since ${state.since}` : ''}.`)
  if (state.stale) {
    const body = [
      ...(tokenless ? ['**Nothing starts the app release by itself:** neither DESKTOP_RELEASE_TOKEN nor MODULE_RELEASE_TOKEN is set in this repository, so a push to main cannot ask Jalez/kehikko-desktop to release, and its schedule is a backstop GitHub often drops. Set one (Actions: write on Jalez/kehikko-desktop).', ''] : []),
      `The newest app release, [${release.tag_name}](${release.html_url}) (${release.published_at}), was built from ${built.slice(0, 8)}. Since then these merges ${tokenless ? 'wait' : `have waited longer than ${STALE_HOURS} h`} for a release:`,
      '',
      list,
      '',
      `Release it: \`gh workflow run auto-release.yml -R ${desktop} --ref main -f mode=release\`. This repository starts that by itself on every push once DESKTOP_RELEASE_TOKEN (or MODULE_RELEASE_TOKEN) is set; the desktop's own schedule is a backstop GitHub often drops. This issue closes itself once nothing waits.`,
    ].join('\n')
    if (dry) console.log(`DRY: would ${open ? `comment on #${open.number}` : 'open'}\n${body}`)
    else if (open) gh(['issue', 'comment', String(open.number), '--repo', repo, '--body', body])
    else {
      gh(['label', 'create', 'app-stale', '--repo', repo, '--color', 'fbca04', '--description', 'the app is behind main', '--force'])
      console.log(gh(['issue', 'create', '--repo', repo, '--title', TITLE, '--label', 'app-stale', '--body', body]).trim())
    }
    console.log(`::${tokenless ? 'error' : 'warning'}::${TITLE}: ${state.waiting.length} merge(s) wait since ${state.since}${tokenless ? ', and no token can start a release' : ''}.`)
  } else if (open && state.waiting.length === 0) {
    if (dry) console.log(`DRY: would close #${open.number}`)
    else gh(['issue', 'close', String(open.number), '--repo', repo, '--comment', `Released: ${release.tag_name} covers main up to ${built.slice(0, 8)}.`])
  }
}
