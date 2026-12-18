import type { Database } from 'bun:sqlite'
import { LIMITS, type ActivityItem } from 'kehikot-module-protocol'
import { MOVED_QUESTIONS, isReservedId } from '../../src/shared/hostIds.ts'
import type { Inbox } from './inbox.ts'
import type { AgentMessages } from '../messages/agentMessages.ts'
import { endedOf, writersTo } from '../messages/endedSessions.ts'
import { editCanvas, listCanvases, type PlacementInput } from '../projects/canvases.ts'
import { keep } from '../projects/kehikot.ts'

type Retired = { id: string; replacedBy?: string }
type Official = { id: string; role?: string }

/** At startup only. Keep an existing successor exactly where it is. Otherwise reuse the old
 * rectangle without handing the new module the previous one's prompts, filters or version. */
export function migrateRetired(db: Database, retired: readonly Retired[], current: readonly Official[], inbox: Inbox, messages: AgentMessages): void {
  const successors = new Map(current.map((one) => [one.id, one]))
  const moves = new Map<string, string>()
  const mailboxes = new Set<string>()
  for (const { id, replacedBy } of retired) {
    if (!replacedBy || !successors.has(replacedBy) || id === replacedBy) continue
    moves.set(id, replacedBy)
    if (successors.get(replacedBy)?.role === 'inbox') mailboxes.add(id)
  }
  if (!moves.size) return
  const changed = new Set<number>()
  for (const canvas of listCanvases(db)) {
    if (!canvas.placements.some((p) => moves.has(p.i))) continue
    const present = new Set(canvas.placements.map((p) => p.i))
    const placements: PlacementInput[] = []
    for (const p of canvas.placements) {
      const i = moves.get(p.i)
      if (!i) placements.push(p)
      else if (!present.has(i)) {
        present.add(i)
        placements.push({ i, x: p.x, y: p.y, w: p.w, h: p.h, collapsed: p.collapsed, tiled: p.tiled })
      }
    }
    editCanvas(db, canvas.id, { placements })
    if (canvas.project !== null) changed.add(canvas.project)
  }
  for (const project of changed) keep(db, project)
  if (!mailboxes.size) return

  // Only projects with questions for a predecessor need their correspondence read.
  const projects = new Set<number>()
  const asked = db.query<{ project: number }, [string]>("select distinct project from agent_messages where kind = 'question' and to_json = ?")
  for (const module of mailboxes) {
    for (const row of asked.all(JSON.stringify({ module }))) projects.add(row.project)
  }
  for (const project of projects) {
    const mail = messages.all(project)
    const answered = new Set(mail.filter((m) => m.from.person).map((m) => m.replyTo))
    const ended = endedOf(inbox.all(project), [...mailboxes].flatMap((module) => writersTo(module, mail)))
    const items: ActivityItem[] = []
    for (const m of mail) {
      if (!m.to.module || !mailboxes.has(m.to.module) || m.kind !== 'question' || answered.has(m.id)) continue
      const { module, session } = m.from
      if (!session || isReservedId(module) || ended.some((one) => one.module === module && one.session === session && one.at >= m.at)) continue
      items.push({
        id: 'message-' + m.id, state: 'attention', label: m.body.slice(0, LIMITS.ACTIVITY_LABEL),
        question: { text: m.body.slice(0, LIMITS.ACTIVITY_QUESTION), to: { module, session }, replyTo: m.id,
          ...(m.choices.length ? { choices: m.choices } : {}) },
      })
    }
    inbox.report(project, MOVED_QUESTIONS, 'Inbox', items, { origin: 'host' })
  }
}
