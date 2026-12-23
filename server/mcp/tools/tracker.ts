import { LIMITS, doorSpaceOf, methodParams, spaceArgument, type TrackerReading, type TrackerRow } from 'kehikot-module-protocol'

import { READS_DEFAULT, readsOf, writtenReads } from '../../../src/shared/trackerReads.ts'
import { rowReadSaid } from '../../../src/shared/trackerAge.ts'
import { listingText, rolesOf, sourceName } from '../../../src/shared/trackerSources.ts'
import { reviewsAgain } from '../../inbox/trackerNotices.ts'
import type { Canvas } from '../../projects/canvases.ts'
import { projectById } from '../../projects/projects.ts'
import type { Edit } from '../../trackers/edit.ts'
import { elsewhere, type Scope } from '../../trackers/reading.ts'
import { spaceTree } from '../../projects/spaces.ts'
import type { Source } from '../../trackers/sources.ts'
import type { Door } from '../door.ts'
import { KEHIKKO_PROPERTY } from '../params.ts'
import { kehikkoTool } from '../tool.ts'
import { missingSaid } from '../words.ts'
import { askedNew, NEW_PROPERTIES, readNew } from './trackerNew.ts'
import { elsewhereSaid, readOneSaid, readText, TEXT_PROPERTY, TEXT_REFS } from './trackerText.ts'
import { PROJECT_TRACKERS_AT } from '../../../src/shared/settingsPlaces.ts'

export const readTracker = kehikkoTool({
  name: 'read_tracker',
  schema: {
    description:
      'What GitHub and GitLab last said about issues, merge requests and pull requests in the project a kehikko '
      + 'is standing in — the one reading every module on the canvas shows, read with the person’s own logged-in '
      + 'gh and glab. Name refs (e.g. "gh#41", "#2274", "!1848", "gh:owner/repo#12"), or a space — which includes every space under it, at any '
      + 'depth; [] or "/" is Root, the whole project — or neither for this conversation’s own space (the whole project when it has none). Says when the reading is from and which sources failed. refresh: true reads the '
      + 'trackers again first and waits for it, which every module on the canvas then sees; leave it off to '
      + 'answer from what was last read. new: true lists only what is new since you last asked, one line each — the '
      + 'cheap way to find what needs doing; text: true with refs reads what is written on the few you need.',
    inputSchema: {
      type: 'object',
      properties: {
        ...KEHIKKO_PROPERTY,
        refs: { type: 'array', items: { type: 'string' }, description: `Up to ${LIMITS.TRACKER_ASK} refs, of the project’s own sources (its git remotes and the sources added to it); one of any other repository is answered only if it is held already.` },
        ...spaceArgument,
        refresh: { type: 'boolean', description: 'Read the trackers again before answering.' },
        whole: {
          type: 'boolean',
          description:
            'For a conversation that belongs to a space, where leaving out refs reads that space and everything under it: true '
            + 'reads the whole project instead (the same as space: []).',
        },
        ...NEW_PROPERTIES,
        ...TEXT_PROPERTY,
      },
    },
  },
  run: ({ door, canvas }, args) => readTrackerAt(canvas, args, door),
})

export const setTrackerSource = kehikkoTool({
  name: 'set_tracker_source',
  schema: {
    description:
      'Change which repositories the project’s trackers read — one edit per call. The sources are where '
      + 'references like gh#41 or !7 are looked up, and every module that shows issues or changes reads from '
      + 'them (read_tracker lists them and what each is for). action "add" takes a repository link '
      + '(https://github.com/owner/repo, git@host:group/proj.git) or owner/repo with tracker (and host for a '
      + 'self-hosted GitLab), or owner/prefix* for every GitHub repository of an owner whose name starts so and the '
      + 'person’s login can read, without archived ones and forks: a search instead of a request per repository, its items '
      + 'spelled gh:owner/repo#n (owner/* is all of them: costlier, so name a prefix when one fits); "default" makes a source the one short spellings mean for its tracker (value: '
      + 'false does not leave a tracker without one); "list" sets whether its recent issues and changes are '
      + 'listed; "reads" narrows what a listed source\'s listing reads — kinds (issues, tasks, changes), closed '
      + '(false: open only; a number: open and closed within that many days; true: every state) and since (only '
      + 'what changed since the last read), each kept as it is when left out; a ref somebody names is still read; '
      + '"off" stops reading a repository a git remote names (value: false turns it back on); "remove" '
      + 'takes out a source somebody added; "forks" reads an owner-wide source’s forks too (value: false does not). A source named by a git remote cannot be removed, only turned off. '
      + 'This cannot log anybody in: if gh or glab is not logged in, the person must run its auth login in a '
      + 'terminal once. Writes .kehikot/host/trackers.json in the project; every container is told.',
    inputSchema: {
      type: 'object',
      properties: {
        ...KEHIKKO_PROPERTY,
        action: { type: 'string', enum: ['add', 'remove', 'default', 'list', 'off', 'reads', 'forks'] },
        source: {
          type: 'string',
          description: 'For add: a repository link, owner/repo or owner/prefix*. For the rest: a source as read_tracker names it (owner/repo or host/group/project).',
        },
        tracker: { type: 'string', enum: ['github', 'gitlab'], description: 'For add of owner/repo, or a link on a host that does not say.' },
        host: { type: 'string', description: 'For add of owner/repo on a self-hosted GitLab.' },
        value: { type: 'boolean', description: 'For default, list, off and forks: on (default true) or off. For add: whether to make it the default.' },
        kinds: {
          type: 'array',
          items: { type: 'string', enum: ['issues', 'tasks', 'changes'] },
          description: 'For reads: the kinds its listing reads (tasks: a GitLab work item type; changes: merge or pull requests).',
        },
        closed: {
          type: ['boolean', 'integer'],
          description: 'For reads: false reads open items only; a number of days (1 to 3650) also reads what closed or merged within it; true reads every state.',
        },
        since: { type: 'boolean', description: 'For reads: read only what changed since the last read, merged into what is held.' },
      },
      required: ['action', 'source'],
    },
    annotations: {
      title: 'Change the tracker sources',
      /* It writes the project's trackers.json. */
      readOnlyHint: false,
      /* Only `remove` takes anything out, and a hint cannot vary by argument; it is the one that can lose a person's choice. */
      destructiveHint: true,
      /* Setting a flag twice is the same file; adding twice is one source. */
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  run: ({ door, canvas }, args) => setTrackerSourceAt(canvas, args, door),
})

/**
 * One row of the tracker reading as `read_tracker` says it: state, pipeline,
 * review, board column, (protocol 2.7.0) the reviewers, the person's roles,
 * the review threads and the last push, (2.8.0) the branches, the stack
 * and the last activity, (2.11.0) a GitLab issue's work item type and
 * (2.19.0) an issue's linked branches, and (2.26.0) the work that is part
 * of an issue — `#12 issue (task) open` — each only when the row has it.
 */
export function trackerLine(row: TrackerRow): string {
  return `${row.ref} ${row.kind}${row.workItem ? ` (${row.workItem.replace(/_/g, ' ')})` : ''} ${row.state}${row.stateReason ? ` (${row.stateReason.toLowerCase()})` : ''}`
    + `${row.draft ? ' draft' : ''}${row.pipeline ? ` pipeline:${row.pipeline}` : ''}${row.review ? ` review:${row.review}` : ''}`
    + `${(row.columns ?? (row.column ? [row.column] : [])).map((c) => ` column:"${c.name}" on "${c.board}"`).join('')}`
    + `${row.reviewers?.length ? ` reviewers:${row.reviewers.map((r) => `${r.login}(${r.state})`).join(',')}` : ''}`
    + `${row.myRoles?.length ? ` my roles:${row.myRoles.join(',')}` : ''}`
    + `${row.discussions ? ` threads:${row.discussions.unresolved} unresolved,${row.discussions.resolved} resolved` : ''}`
    + `${row.lastPushAt ? ` pushed:${row.lastPushAt}` : ''}`
    + `${row.baseBranch ? ` base:${row.baseBranch}` : ''}${row.headBranch ? ` head:${row.headBranch}` : ''}`
    + `${row.branches?.length ? ` linked branches:${row.branches.map((b) => b.name).join(',')}` : ''}`
    + `${row.stack ? ` stack:${row.stack.below ? `on ${row.stack.below}` : 'bottom'}${row.stack.above.length ? `,under ${row.stack.above.join('+')}` : ''}` : ''}`
    + `${row.lastActivity ? ` last:${row.lastActivity.kind} by ${row.lastActivity.login}${row.lastActivity.mine === true ? ' (me)' : row.lastActivity.mine === false ? ' (not me)' : ''} at ${row.lastActivity.at}` : ''}`
    + ` — ${row.title}${tiesOf(row)}`
}

/**
 * A row's ties to other refs, in brackets: its closing links as the protocol
 * words them (`closes #12`, `closed-by !7`), then the work that is only part of
 * an issue (protocol 2.26.0) — `contributes to #12` on the change,
 * `has contributions from !7` on the issue. Never one for the other.
 */
function tiesOf(row: TrackerRow): string {
  const ties = [
    ...row.links.map((l) => `${l.relation} ${l.ref}`),
    ...(row.contributes ?? []).map((ref) => `contributes to ${ref}`),
    ...(row.contributedBy?.length ? [`has contributions from ${row.contributedBy.join(', ')}`] : []),
  ]
  return ties.length ? ` [${ties.join(', ')}]` : ''
}

/**
 * Which of the refs an agent named are refused: of a repository that is none of the project's own, and not
 * answered from what is held — with `text`, what is written on it not held either.
 */
function refusedOf(refs: readonly string[], reading: TrackerReading, own: readonly Source[], text: boolean): string[] {
  const unread = new Set(reading.missing.filter((m) => text || m.reason === 'no-tracker').map((m) => m.ref))
  if (text) for (const row of reading.rows) if (!row.detail) unread.add(row.ref)
  return [...new Set(refs)].filter((ref) => unread.has(ref) && elsewhere(own, ref))
}

/**
 * The shared tracker reading, for an agent: the same rows a module gets from
 * `tracker.get`, as lines. A read of the host's material, plus — with
 * `refresh` — the same read a person's "Refresh all" starts.
 */
async function readTrackerAt(
  canvas: Canvas,
  args: Record<string, unknown>,
  door: Door,
): Promise<{ text: string; failed: boolean }> {
  if (!door.trackers) return { text: 'This host has no tracker reading to answer from.', failed: true }
  const project = canvas.project === null ? null : projectById(door.db, canvas.project)
  if (!project) {
    return { text: `kehikko ${canvas.id} (${canvas.name}) is in no project, so there is no tracker reading for it. Pass project (a project’s folder, name or id) to act on any project this host knows.`, failed: true }
  }
  if (project.missing) return { text: missingSaid(project), failed: true }
  const now = door.now?.() ?? Date.now()
  const asksNew = args.new === true ? askedNew(args, now) : null
  if (asksNew && !asksNew.ok) return { text: asksNew.why, failed: true }
  const text = args.text === true
  if (text && !(Array.isArray(args.refs) && args.refs.length <= TEXT_REFS)) {
    return { text: `text reads what is written on the items named: pass refs, at most ${TEXT_REFS}. Nothing was read.`, failed: true }
  }
  /* Protocol 2.137.0: which space, read once (`doorSpaceOf`: space, the older epic, this conversation's own space, Root).
     A conversation reads its own space and everything under it unless it asks for more; `new` and `whole` read Root. */
  const here = door.here && door.here.project.id === project.id ? door.here : null
  const named = args.space !== undefined || args.epic !== undefined
  const place = !asksNew && args.whole !== true && here ? { epic: here.epic, parts: here.parts, space: (here.space ?? []).map((id) => ({ id, name: '' })) } : null
  const space = args.refs !== undefined ? null : doorSpaceOf(named ? args : {}, spaceTree(project.path), named ? null : place)
  if (space && !space.ok) return { text: `nothing was read — ${space.why}`, failed: true }
  const asked = methodParams['tracker.get'].safeParse(args.refs !== undefined ? { refs: args.refs } : { space: space && space.ok ? space.ids : [] })
  if (!asked.success) {
    const issue = asked.error.issues[0]
    return { text: `nothing was read — ${issue?.path.join('.') || 'the call'}: ${issue?.message ?? 'malformed'}.`, failed: true }
  }
  const scope: Scope = Array.isArray(asked.data.refs) ? { refs: asked.data.refs, agent: true as const } : { space: asked.data.space ?? [] }
  const ownSpace = space && space.ok && space.from === 'session' && space.ids.length ? space : null
  let refreshed = ''
  if (args.refresh === true) {
    const result = await door.trackers.refresh(project.path, scope, 'asked')
    /* Forgotten while it was read: asking the reading now would hold the project, and write there, again. */
    if (!projectById(door.db, project.id)) {
      return { text: `${project.name} is no longer on the project list, so there is no tracker reading for it.`, failed: true }
    }
    refreshed =`Refreshed: ${result.outcome}${result.why ? ` — ${result.why.replace(/\.$/, '')}` : ''}.\n`
  }
  /* An agent's question starts no read, but of the one item whose text it asks and the reading does not hold (`Trackers.readOne`). */
  const one = text && 'refs' in scope && scope.refs?.length === 1 ? scope.refs[0]! : null
  /* What is held is answered: right after a start, once the reading has loaded from disk. */
  await door.trackers.ready?.(project.path)
  const readNow = one !== null && door.trackers.readOne ? await door.trackers.readOne(project.path, one) : null
  const own = await door.trackers.own(project.path)
  if (!projectById(door.db, project.id)) {
    return { text: `${project.name} is no longer on the project list, so there is no tracker reading for it.`, failed: true }
  }
  if (readNow?.outcome === 'elsewhere') return { text: `${refreshed}${readOneSaid(readNow)}`, failed: true }
  /* What an agent names leads only to reads of the project's own sources (`Asker`): the rest is refused in words, and what is held of it answered. */
  const whole = door.trackers.get(project.path, scope, text ? 'detail' : 'summary', { by: 'agent', own })
  if ('refused' in whole) return { text: whole.refused, failed: true }
  const away = 'refs' in scope ? refusedOf(scope.refs ?? [], whole, own, text) : []
  const reading = { ...whole, missing: whole.missing.filter((m) => !away.includes(m.ref)) }
  if (away.length && !reading.rows.length && !reading.missing.length) return { text: `${refreshed}${elsewhereSaid(away)}`, failed: true }
  if (asksNew) return readNew(asksNew, door, project, reading, refreshed, now)
  if (text) return readText(reading, refreshed, readNow, away)
  const listing = door.trackers.describe ? await door.trackers.describe(project.path) : null
  const first = `${ownSpace ? `This conversation's space, ${ownSpace.said} (${ownSpace.ids.join('/')}): the refs it and every space under it hold. whole: true reads the whole project.\n` : ''}${refreshed}${away.length ? `${elsewhereSaid(away)}\n` : ''}`
  const fullAt = door.trackers.freshness ? door.trackers.freshness(project.path).fullAt : undefined
  return { text: `${first}${listing ? `${listingText(listing, Date.now())}\n\n` : ''}${readingText(project.name, reading, fullAt, reviewsAgain(door.db, project.id))}`, failed: false }
}

/**
 * The reading as lines: its sources, its rows, and what is not in it. `fullAt`, when the host
 * says it, is when the project was last read whole: the reading is dated by it, and a row read
 * after it (one somebody refreshed) carries its own time, so a freshly read row is told from
 * the rest (`rowReadSaid`). `again`: why a change's review is asked of the person again, by ref.
 */
export function readingText(project: string, reading: TrackerReading, fullAt?: string | null, again: ReadonlyMap<string, string> = new Map()): string {
  const sources = reading.sources
    .map((s) => `${s.tracker} ${s.host}/${s.repo}${s.default ? ' (default)' : ''}: ${s.error ? `FAILED — ${s.error}` : s.at ? `read ${s.at}` : 'never read'}`)
    .join('\n')
  const shown = reading.rows.slice(0, 300)
  return (
    `Tracker reading for ${project}, ${dated(reading.at, fullAt, fullAt ? reading.rows.filter((row) => rowReadSaid(row.readAt, fullAt)).length : 0)}`
    + `${reading.refreshing ? ' (a read is running now)' : ''}.\n${sources || 'No sources.'}\n\n`
    + (shown.length ? shown.map((row) => `${trackerLine(row)}${fullAt === undefined ? '' : rowReadSaid(row.readAt, fullAt)}${again.has(row.ref) ? `\n  ${again.get(row.ref)}` : ''}`).join('\n') : 'No rows.')
    + (reading.rows.length > shown.length ? `\n…and ${reading.rows.length - shown.length} more.` : '')
    + (reading.missing.length ? `\n\nNot in the reading: ${reading.missing.map((m) => `${m.ref} (${m.reason})`).join(', ')}.` : '')
  )
}

/** When the reading is from: the whole read, and when it changed after that; only `at` from a host that does not say. */
function dated(at: string | null, fullAt: string | null | undefined, since: number): string {
  if (fullAt === undefined) return at ? `last changed ${at}` : 'never read'
  if (fullAt === null) return at ? `never read whole; single items read, last changed ${at}` : 'never read'
  return `read whole ${fullAt}${since ? `; ${since} item${since === 1 ? '' : 's'} read since, marked read:` : ''}`
}

/**
 * `set_tracker_source`: one edit of the project's tracker sources, through the
 * same writer the page's panel uses, refused in the same sentences. It cannot
 * log in to `gh` or `glab`, and says so where that is what is missing.
 */
async function setTrackerSourceAt(
  canvas: Canvas,
  args: Record<string, unknown>,
  door: Door,
): Promise<{ text: string; failed: boolean }> {
  const trackers = door.trackers
  if (!trackers?.edit || !trackers.describe) return { text: 'This host has no tracker sources to change.', failed: true }
  const project = canvas.project === null ? null : projectById(door.db, canvas.project)
  if (!project) return { text: `kehikko ${canvas.id} (${canvas.name}) is in no project, so there are no tracker sources to change. Pass project (a project’s folder, name or id) to act on any project this host knows.`, failed: true }
  if (project.missing) return { text: missingSaid(project), failed: true }
  const action = args.action
  const source = typeof args.source === 'string' && args.source.length <= 600 ? args.source.trim() : ''
  if (action !== 'add' && action !== 'remove' && action !== 'default' && action !== 'list' && action !== 'off' && action !== 'reads' && action !== 'forks') {
    return { text: 'set_tracker_source needs action: add, remove, default, list, off, reads or forks.', failed: true }
  }
  if (!source) return { text: 'set_tracker_source needs source: a repository link or owner/repo.', failed: true }
  const tracker = args.tracker === 'github' || args.tracker === 'gitlab' ? args.tracker : undefined
  const host = typeof args.host === 'string' && args.host.length <= 253 ? args.host : undefined
  const value = typeof args.value === 'boolean' ? args.value : undefined

  let edit: Edit
  if (action === 'add') {
    edit = { kind: 'add', input: source, ...(tracker ? { tracker } : {}), ...(host ? { host } : {}), ...(value ? { default: true } : {}) }
  } else {
    const now = await trackers.describe(project.path)
    if (now.broken) return { text: `${now.broken.file} will not read (${now.broken.why}); the person can start it fresh in ${PROJECT_TRACKERS_AT}. Nothing was changed.`, failed: true }
    const wanted = source.toLowerCase()
    const found = now.sources.filter((s) => {
      const name = sourceName(s).toLowerCase()
      return name === wanted || s.repo.toLowerCase() === wanted || `${s.host}/${s.repo}`.toLowerCase() === wanted
    })
    if (found.length !== 1) {
      return {
        text:
          `${found.length ? 'More than one source answers to that' : `No source is called "${source}"`}. The sources are: `
          + `${now.sources.map((s) => `${s.tracker} ${s.host}/${s.repo}`).join(', ') || 'none'}. Nothing was changed.`,
        failed: true,
      }
    }
    const one = found[0]!
    const key = { tracker: one.tracker, host: one.host, repo: one.repo }
    if (action === 'reads') {
      /* The choices not given stay as they are. */
      const was = readsOf(one.reads ?? {}) ?? READS_DEFAULT
      const next = readsOf({
        kinds: args.kinds ?? was.kinds,
        closed: args.closed ?? was.closed,
        since: args.since ?? was.since,
      })
      if (!next) {
        return { text: 'reads takes kinds (any of issues, tasks, changes; at least one), closed (true, false or 1 to 3650 days) and since (true or false). Nothing was changed.', failed: true }
      }
      edit = { kind: 'set', ...key, reads: writtenReads(next) }
    } else {
      edit =
        action === 'remove'
          ? { kind: 'remove', ...key }
          : action === 'default'
            ? { kind: 'set', ...key, default: value ?? true }
            : action === 'list'
              ? { kind: 'set', ...key, list: value ?? true }
              : action === 'forks'
                ? { kind: 'set', ...key, forks: value ?? true }
                : { kind: 'set', ...key, off: value ?? true }
    }
  }
  const done = await trackers.edit(project.path, edit)
  if (done.outcome === 'declined') return { text: `${done.why} Nothing was changed.`, failed: true }
  const roles = done.listing.sources
    .map((s) => `- ${s.tracker} ${sourceName(s)}: ${rolesOf(s).join('; ')}.`)
    .join('\n')
  return {
    text:
      `${done.outcome === 'unchanged' ? done.said || done.why : done.said} The sources now:\n${roles || 'none'}\n`
      + 'The host is reading them again; read_tracker has what came of it. This tool cannot log in to gh or glab: '
      + 'if a source fails as not logged in, the person has to run its auth login in a terminal once.',
    failed: false,
  }
}
