import { linkKey } from 'kehikot-module-protocol'

import { LinkMarks } from '../../projects/linkMarks.ts'
import type { Project } from '../../projects/projects.ts'
import { editSpaceLinks, readSpaceLinks } from '../../projects/spaceLinks.ts'
import type { LogRow, ParentStore } from './store.ts'

/** The person's Take back of a link a parent added (`Orchestration.takeBack`): removed, unless the person kept it as theirs. */
export function linkTakenBack(project: Project, store: Pick<ParentStore, 'db'>, line: Pick<LogRow, 'undo'>): { ok: true; said: string } | { ok: false; why: string } {
  const key = typeof line.undo?.key === 'string' ? line.undo.key : null
  const read = readSpaceLinks(project.path)
  if (!key || !read.ok) return { ok: false, why: read.ok ? 'That link cannot be named any more.' : read.why }
  const link = read.file.links.find((one) => linkKey(one) === key)
  if (!link) return { ok: true, said: 'That link is not there any more.' }
  if (!link.by) return { ok: false, why: 'That link is yours now (you kept it); remove it where the links between spaces are shown.' }
  const done = editSpaceLinks(project.path, { remove: key })
  if (done.outcome === 'declined') return { ok: false, why: done.why }
  if (project.uid) new LinkMarks(store.db).forget(project.uid, key)
  return { ok: true, said: 'The link was removed.' }
}
