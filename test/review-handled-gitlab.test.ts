import { describe, expect, test } from 'bun:test'
import type { TrackerRow } from 'kehikot-module-protocol'

import { mergeRow } from '../server/trackers/gitlab.ts'
import { lastPushOf, requestedAt } from '../server/trackers/gitlabReview.ts'
import { withRoles } from '../server/trackers/roles.ts'
import type { Source } from '../server/trackers/sources.ts'
import { DEFAULT_NOTICES, factsOf, happenings, itemId, noticeItem, type Seen } from '../src/shared/trackerNotices.ts'

/*
 * Jalez/kehikko#785: handled review requests on GitLab merge requests stayed in Needs you. The push time counted the
 * head pipeline's creation, which a retry, a schedule or a merged-results run moves with nobody pushing, so a verdict at
 * the current head looked older than "the last push". GitLab-shaped answers (the GraphQL fields the reading asks), one
 * per case in the issue. Nothing reaches a forge.
 */

const gl: Source = { tracker: 'gitlab', host: 'gitlab.example.org', repo: 'group/project', default: true, listed: true }
const NOW = '2026-12-11T12:00:00.000Z'
const ME = 'jaakko'

const note = (by: string, at: string, body: string, system = false) => ({ system, body, createdAt: at, author: { username: by }, position: null })
const mr = (iid: number, over: Record<string, unknown>) => ({
  iid: String(iid),
  state: 'opened',
  title: `!${iid}`,
  webUrl: `https://gitlab.example.org/group/project/-/merge_requests/${iid}`,
  draft: false,
  description: '',
  approved: false,
  author: { username: 'mona', name: 'Mona' },
  assignees: { nodes: [] },
  labels: { nodes: [] },
  approvedBy: { nodes: [] },
  resolvableDiscussionsCount: 0,
  resolvedDiscussionsCount: 0,
  commits: { nodes: [{ committedDate: '2026-12-10T08:00:00Z' }] },
  /* A pipeline made long after the last push: a retry, a schedule, a merged-results run. */
  headPipeline: { status: 'SUCCESS', createdAt: '2026-12-11T11:00:00Z', finishedAt: '2026-12-11T11:20:00Z' },
  ...over,
})
const me = (state: string, approved = false) => ({ nodes: [{ username: ME, name: 'Jaakko', mergeRequestInteraction: { approved, reviewState: state } }] })
const row = (raw: unknown): TrackerRow => withRoles(mergeRow(gl, raw, NOW)!, ME)

/** The notice as it stood with the review asked, then the reading of `now`: whether it still needs the person. */
function needsMe(now: TrackerRow): boolean {
  const asked = row(mr(now.number, { reviewers: me('UNREVIEWED'), notes: { nodes: [] } }))
  const seen: Seen = { id: itemId(asked), ref: asked.ref, title: asked.title, facts: factsOf(asked), events: [{ kind: 'review-requested', at: 1 }], since: 1, at: 1 }
  const fresh = happenings(seen, now, ME, 2, 1)
  const next: Seen = { ...seen, facts: factsOf(now), events: [...seen.events, ...fresh] }
  return noticeItem(next, DEFAULT_NOTICES)?.state === 'attention'
}

describe('the last push on GitLab', () => {
  test('is the newest "added N commits" note, else the newest commit; never a pipeline', () => {
    expect(lastPushOf({ nodes: [{ committedDate: '2026-12-10T08:00:00Z' }] }, { nodes: [] })).toBe('2026-12-10T08:00:00.000Z')
    expect(lastPushOf({ nodes: [{ committedDate: '2026-12-01T08:00:00Z' }] }, { nodes: [note('mona', '2026-12-10T09:00:00Z', 'added 2 commits', true), note('mona', '2026-12-09T09:00:00Z', 'added 1 commit', true)] })).toBe(
      '2026-12-10T09:00:00.000Z',
    )
  })

  test('who was asked to review, and when', () => {
    const asked = requestedAt({ nodes: [note('mona', '2026-12-10T09:00:00Z', 'requested review from @jaakko and @bob', true), note('mona', '2026-12-10T10:00:00Z', 'requested review from @Jaakko', true)] })
    expect(asked.get('jaakko')).toBe('2026-12-10T10:00:00.000Z')
    expect(asked.get('bob')).toBe('2026-12-10T09:00:00.000Z')
  })
})

describe('the cases of #785', () => {
  test('!5851, !5853: approved after the latest request, "Fixed" replies after: handled', () => {
    const now = row(
      mr(5851, {
        reviewers: me('APPROVED', true),
        approvedBy: { nodes: [{ username: ME }] },
        notes: {
          nodes: [
            note('mona', '2026-12-10T09:00:00Z', 'added 1 commit', true),
            note('mona', '2026-12-10T09:05:00Z', 'requested review from @jaakko', true),
            note(ME, '2026-12-10T10:00:00Z', 'approved this merge request', true),
            note('mona', '2026-12-10T11:00:00Z', 'Fixed'),
            note('mona', '2026-12-10T11:01:00Z', 'Fixed'),
          ],
        },
      }),
    )
    expect(now.myRoles).toContain('reviewer-done')
    expect(needsMe(now)).toBe(false)
  })

  test('!5991: changes requested at the current head, a pipeline since: handled, and no "new commits"', () => {
    const now = row(
      mr(5991, {
        reviewers: me('REQUESTED_CHANGES'),
        notes: { nodes: [note('mona', '2026-12-10T09:00:00Z', 'added 3 commits', true), note(ME, '2026-12-10T10:00:00Z', 'requested changes', true)] },
      }),
    )
    expect(now.myRoles).toContain('reviewer-done')
    expect(needsMe(now)).toBe(false)
  })

  test('!5373, !5802, !5883, !5914: approved, nothing new: handled', () => {
    for (const iid of [5373, 5802, 5883, 5914]) {
      const now = row(mr(iid, { reviewers: me('APPROVED', true), approvedBy: { nodes: [{ username: ME }] }, notes: { nodes: [note(ME, '2026-12-10T10:00:00Z', 'approved this merge request', true)] } }))
      expect(now.myRoles).toContain('reviewer-done')
      expect(needsMe(now)).toBe(false)
    }
  })

  test('still unreviewed by GitLab’s word, but the person’s own note is newer than the request and the push: handled', () => {
    const now = row(
      mr(6001, {
        reviewers: me('UNREVIEWED'),
        notes: {
          nodes: [
            note('mona', '2026-12-10T09:00:00Z', 'added 1 commit', true),
            note('mona', '2026-12-10T09:05:00Z', 'requested review from @jaakko', true),
            note(ME, '2026-12-10T10:00:00Z', 'One thing: the error path is not tested.'),
          ],
        },
      }),
    )
    expect(now.reviewers?.[0]?.state).toBe('commented')
    expect(needsMe(now)).toBe(false)
  })

  test('the author pushed after the verdict, or asked again after the person’s note: needs the person again', () => {
    const pushed = row(
      mr(6002, {
        reviewers: me('REQUESTED_CHANGES'),
        notes: { nodes: [note(ME, '2026-12-10T10:00:00Z', 'requested changes', true), note('mona', '2026-12-10T12:00:00Z', 'added 1 commit', true)] },
      }),
    )
    expect(pushed.myRoles).toContain('reviewer-asked')
    expect(needsMe(pushed)).toBe(true)
    const askedAgain = row(
      mr(6003, {
        reviewers: me('UNREVIEWED'),
        notes: { nodes: [note(ME, '2026-12-10T10:00:00Z', 'Looks fine'), note('mona', '2026-12-10T12:00:00Z', 'requested review from @jaakko', true)] },
      }),
    )
    expect(askedAgain.myRoles).toContain('reviewer-asked')
    expect(needsMe(askedAgain)).toBe(true)
  })
})
