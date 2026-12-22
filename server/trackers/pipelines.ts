import { LIMITS, type PipelineState } from 'kehikot-module-protocol'
import { instant, nodes, obj, str } from './common.ts'

/** GitHub's check rollup as one pipeline word, or nothing when no check ran. */
export function githubPipeline(checks: unknown): PipelineState | undefined {
  const all = nodes(checks).map(obj)
  if (!all.length) {
    /* GraphQL's rollup is one object with a `state`. */
    const state = str(obj(checks).state).toUpperCase()
    if (state === 'SUCCESS') return 'success'
    if (state === 'FAILURE' || state === 'ERROR') return 'failed'
    if (state === 'PENDING' || state === 'EXPECTED') return 'running'
    return undefined
  }
  const words = all.map((c) => (str(c.conclusion) || str(c.state) || str(c.status)).toUpperCase())
  if (words.some((w) => ['FAILURE', 'ERROR', 'TIMED_OUT', 'STARTUP_FAILURE', 'ACTION_REQUIRED'].includes(w))) return 'failed'
  if (words.some((w) => ['CANCELLED'].includes(w))) return 'canceled'
  if (words.some((w) => ['PENDING', 'QUEUED', 'IN_PROGRESS', 'EXPECTED', 'WAITING', 'REQUESTED', ''].includes(w))) {
    return 'running'
  }
  return words.every((word) => word === 'SUCCESS') ? 'success' : undefined
}

/** A page of passing checks proves nothing about those left off it. A negative
 * aggregate verdict also wins over the individual checks we could read. */
export function currentChecks(rollup: unknown, evidence: { headSha?: string; pipelineSha?: string }): PipelineState | undefined {
  const { headSha, pipelineSha } = evidence
  if (headSha && pipelineSha && headSha !== pipelineSha) return undefined
  const aggregate = githubPipeline(rollup)
  const contexts = obj(rollup).contexts
  if (!contexts) return aggregate === 'success' ? undefined : aggregate
  const seen = githubPipeline(contexts)
  if (seen === 'canceled' || seen === 'failed') return seen
  if (aggregate === 'failed' || aggregate === 'running') return aggregate
  if (seen === 'running') return seen
  if (aggregate !== 'success' || !headSha || !pipelineSha) return undefined
  // Informational checks can accompany a pass. A rerun may still carry
  // the old conclusion, so require a terminal status on every check run.
  let passed = false
  for (const context of nodes(contexts).map(obj)) {
    if ('state' in context) {
      if (context.state !== 'SUCCESS') return undefined
      passed = true
    } else {
      if (context.status !== 'COMPLETED') return undefined
      if (context.conclusion === 'SUCCESS') passed = true
      else if (context.conclusion !== 'NEUTRAL' && context.conclusion !== 'SKIPPED') return undefined
    }
  }
  return passed ? 'success' : undefined
}

/**
 * Where a person sees a pull request's checks (protocol 2.34.0 `pipelineUrl`): its own `/checks`
 * page, spelled from the pull request's URL, since GitHub has no one page for a rollup. Only an
 * `https:` URL, and only when there is a pipeline to see. No time: the rollup carries none, and
 * reading each check's for it would cost a connection per pull request in GitHub's points.
 */
export function checksUrl(url: string, pipeline: PipelineState | undefined): string | undefined {
  if (!pipeline || !/^https:\/\/[^/]+\/.+\/pull\/\d+$/.test(url)) return undefined
  const checks = `${url}/checks`
  return checks.length <= LIMITS.URL ? checks : undefined
}

/** GitLab's pipeline status, in either case, as one of the protocol's words. */
export function gitlabPipeline(status: unknown): PipelineState | undefined {
  const word = str(status).toLowerCase()
  if (!word) return undefined
  if (word === 'success' || word === 'failed' || word === 'running' || word === 'canceled' || word === 'skipped' || word === 'manual') {
    return word
  }
  if (word === 'cancelled') return 'canceled'
  /* created, waiting_for_resource, preparing, pending, scheduled: not started. */
  return 'pending'
}

/**
 * Where a person sees a merge request's head pipeline (protocol 2.34.0 `pipelineUrl`): its own page — REST's
 * `web_url`, or GraphQL's `path` on the merge request's host — else the merge request's Pipelines tab, newest
 * first. Only `https:`.
 */
export function pipelineUrlOf(head: unknown, mergeUrl: string, pipeline: PipelineState | undefined): string | undefined {
  if (!pipeline) return undefined
  const own = str(obj(head).web_url) || str(obj(head).webUrl)
  if (/^https:\/\//.test(own) && own.length <= LIMITS.URL) return own
  if (!/^https:\/\/[^/]+\/.+\/-\/merge_requests\/\d+$/.test(mergeUrl)) return undefined
  const path = str(obj(head).path)
  const page = /^\/[^/].*\/-\/pipelines\/\d+$/.test(path) ? `${new URL(mergeUrl).origin}${path}` : ''
  if (page && page.length <= LIMITS.URL) return page
  const tab = `${mergeUrl}/pipelines`
  return tab.length <= LIMITS.URL ? tab : undefined
}

/**
 * When the head pipeline's state last moved (protocol 2.34.0 `pipelineAt`): when it finished, else
 * when it started, else when it was made — whichever the answer carried. GraphQL is asked for
 * `finishedAt` (a scalar: GitLab costs it once per query, not per merge request) and, with the
 * people, `createdAt`; REST carries all three.
 */
export function pipelineAtOf(head: unknown, pipeline: PipelineState | undefined): string | undefined {
  if (!pipeline) return undefined
  const h = obj(head)
  return instant(h.finishedAt ?? h.finished_at) ?? instant(h.startedAt ?? h.started_at) ?? instant(h.createdAt ?? h.created_at) ?? undefined
}
