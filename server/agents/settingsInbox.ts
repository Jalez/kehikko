import { SETTINGS_INBOX_MODULE, SYNC_TROUBLE_ID } from '../../src/shared/agentSettings.ts'
import type { Inbox } from '../inbox/inbox.ts'
import { machineHome } from '../inbox/machineHome.ts'
import type { SyncDeps } from './agentSync.ts'

/**
 * The sync's two ways of speaking, in the Inbox: a change is one notice line,
 * born done, filed under `SETTINGS_INBOX_MODULE` with the by-line Kehikot; what
 * could not be done is ONE quiet item (low priority) in that module's list,
 * replaced on every run and cleared when nothing is wrong — also in a project
 * it was put in that is no longer the one being looked at.
 *
 * `where` is the projects the person is looking at. Both are about this
 * computer, so each is said in ONE project (`machineHome`), not in every open
 * one: the panel shows every project's items. Nothing is said when there is no
 * project at all.
 */
export function settingsInbox(
  inbox: Pick<Inbox, 'notice' | 'report' | 'openIn'>,
  where: () => number[],
  changed: (project: number, rev: number) => void,
): Pick<SyncDeps, 'tell' | 'trouble'> {
  let said = ''
  return {
    tell(line) {
      const project = machineHome([], where())
      if (project === null) return
      const out = inbox.notice(project, SETTINGS_INBOX_MODULE, 'Kehikot', { epic: '', message: line, level: 'done' }, undefined, 'normal', 'host')
      changed(project, out.rev)
    },
    trouble(problems) {
      /* Where it stands is read from the Inbox, never remembered: one an earlier run put up is cleared too. */
      const held = inbox.openIn(SETTINGS_INBOX_MODULE, SYNC_TROUBLE_ID)
      const home = problems.length ? machineHome(held, where()) : null
      const now = home === null ? [] : [home]
      const text = problems.join('\n')
      if (text === said && held.length === now.length && now.every((project) => held.includes(project))) return
      said = text
      const items = problems.length
        ? [
            {
              id: SYNC_TROUBLE_ID,
              state: 'attention' as const,
              priority: 'low' as const,
              label: problems.length === 1 ? 'One thing in your agent’s setup was left alone' : `${problems.length} things in your agent’s setup were left alone`,
              detail: problems.join(' ').slice(0, 400),
            },
          ]
        : []
      for (const project of new Set([...held, ...now])) {
        const out = inbox.report(project, SETTINGS_INBOX_MODULE, 'Kehikot', now.includes(project) ? items : [], { origin: 'host' })
        changed(project, out.rev)
      }
    },
  }
}
