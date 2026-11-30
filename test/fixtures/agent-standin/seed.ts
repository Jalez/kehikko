/**
 * Merge requests the person is asked to review and no space names, in a scratch host's Inbox, as a
 * tracker reading would have left them. For `dev/adopt.drive.mjs`; run with the scratch host's
 * environment (`KEHIKOT_FRAME_DB`).
 *
 *     bun test/fixtures/agent-standin/seed.ts <project id> <number>…
 */
import { open } from '../../../server/projects/canvases.ts'
import { Inbox } from '../../../server/inbox/inbox.ts'
import { TrackerNotices } from '../../../server/inbox/trackerNotices.ts'

const db = process.env.KEHIKOT_FRAME_DB
if (!db || !db.includes('kehikko-adopt') || db.includes('Application Support')) throw new Error('only ever a scratch database')
const project = Number(process.argv[2])
const numbers = process.argv.slice(3).map(Number)
const held = open(db)
const now = Date.now()
const notices = new TrackerNotices(held, new Inbox(held))
const row = (number: number, reviewers: { login: string; state: string }[], myRoles: string[]) => ({
  ref: `!${number}`,
  tracker: 'gitlab',
  host: 'gitlab.example.org',
  repo: 'group/app',
  number,
  kind: 'change',
  state: 'open',
  title: 'Fix the login redirect',
  url: `https://gitlab.example.org/group/app/-/merge_requests/${number}`,
  labels: [],
  assignees: [],
  links: [],
  authorLogin: 'mona',
  myRoles,
  reviewers,
  headBranch: `feat/login-${number}`,
  updatedAt: new Date(now - 1000).toISOString(),
  readAt: new Date(now).toISOString(),
})
const me = new Map([['gitlab|gitlab.example.org', 'me']])
notices.landed(project, { rows: numbers.map((one) => row(one, [], []) as never), me, epics: new Map() })
const out = notices.landed(project, { rows: numbers.map((one) => row(one, [{ login: 'me', state: 'requested' }], ['reviewer-asked']) as never), me, epics: new Map() })
console.log(`seeded, rev ${out.rev}`)
held.close()
