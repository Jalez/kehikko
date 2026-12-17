import { LIMITS, type ActivityItem } from 'kehikot-module-protocol'

import { CONNECT_INBOX_MODULE, CONNECT_SAYS } from '../../src/shared/connect.ts'
import type { ConnectStore } from './connectStore.ts'

/**
 * The apps an agent connected (`connect_app`), as the Inbox of each one's home project says them: one line an app,
 * with Revoke and Keep it, until the person answers or the app is gone. A line of the same host's list as what the
 * apps deliver (`sayList`), answered by `answerMade` (`connectApp.ts`).
 */

export const MADE_CHOICES = { yes: 'Revoke', no: 'Keep it' } as const
const madeId = (app: string): string => `connected:${app}`
export const madeAppOf = (id: string): string | null => /^connected:(.+)$/.exec(id)?.[1] ?? null

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`)

export function madeItems(store: ConnectStore, project: number): ActivityItem[] {
  return store.made().flatMap(({ app: id, by, file, at }): ActivityItem[] => {
    const app = store.app(id)
    if (!app || app.projects[0] !== project) return []
    return [
      {
        id: madeId(id),
        state: 'attention',
        priority: 'low',
        label: clip(CONNECT_SAYS.made(app.name), LIMITS.ACTIVITY_LABEL),
        detail: clip(CONNECT_SAYS.madeDetail(by, file), LIMITS.ACTIVITY_DETAIL),
        since: at,
        question: {
          text: clip(CONNECT_SAYS.madeAsk(app.name, by, file), LIMITS.ACTIVITY_QUESTION),
          choices: [MADE_CHOICES.yes, MADE_CHOICES.no],
          to: { module: CONNECT_INBOX_MODULE, session: madeId(id) },
        },
      } as ActivityItem,
    ]
  })
}
