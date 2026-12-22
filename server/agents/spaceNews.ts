import type { Database } from 'bun:sqlite'
import { projectById } from '../projects/projects.ts'

export function spaceNews(
  news: unknown,
  db: Database,
  parentMoved: (project: number) => void,
  spacesMoved: (root: string) => void,
  reported: (root: string) => void,
  messagesMoved: (root: string) => void,
) {
  const said = news as { map?: number; epics?: number; messages?: number }
  const rootOf = (project: number | undefined) => (typeof project === 'number' ? projectById(db, project)?.path : undefined)
  if (typeof said.epics === 'number') parentMoved(said.epics)
  /* Protocol 2.179.0: the page reads the parents' view on its own news only, so a change of the spaces works it out here. */
  if (typeof said.map === 'number') parentMoved(said.map)
  const root = rootOf(said.map ?? said.epics)
  if (root) spacesMoved(root)
  const messagesRoot = rootOf(said.messages)
  if (messagesRoot) reported(messagesRoot)
  if (messagesRoot) messagesMoved(messagesRoot)
}
