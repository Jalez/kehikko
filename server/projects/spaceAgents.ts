import type { Database } from 'bun:sqlite'
import { kehikkoOfSpace } from '../../src/shared/spaceKehikot.ts'
import { ensureKehikkoSettings } from './kehikkoSettings.ts'
import { listCanvases } from './canvases.ts'
import { spaceTreeView } from './spaces.ts'
import type { SpaceKehikot } from './spaceKehikot.ts'

export function agentSpaceKeys(path: string, remembered: Readonly<Record<string, string>> = {}) {
  const keys = new Set(['', ...Object.keys(remembered)])
  function visit(nodes: ReturnType<typeof spaceTreeView>, prefix = '') {
    for (const node of nodes) {
      const key = prefix + node.id
      keys.add(key)
      visit(node.children, key + '/')
    }
  }
  visit(spaceTreeView(path))
  return [...keys].sort()
}

/** One transactional snapshot. Never consult a later layout for an existing space.
 * A missing binding with conflicting legacy choices must be settled by the person. */
export function migrateSpaceAgents(db: Database, layouts: SpaceKehikot) {
  ensureKehikkoSettings(db)
  if (db.query("select 1 from sqlite_master where type='table' and name='space_agents'").get()) return
  db.transaction(() => {
    const memory = layouts.all()
    const canvases = listCanvases(db)
    db.exec(`create table space_agents (
      project integer not null references projects(id) on delete cascade,
      key text not null, primary_module text, secondary_module text,
      later text not null default '[]', at integer not null, conflict integer not null default 0,
      primary key(project,key))`)
    const copy = db.query(`insert into space_agents(project,key,primary_module,secondary_module,later,at)
      select project,?,primary_module,secondary_module,later,at from kehikko_settings where project=? and key=?`)
    for (const {id, path} of db.query<{id:number;path:string},[]>('select id,path from projects where id in (select project from kehikko_settings)').all()) {
      const own = canvases.filter(c => c.project === id)
      const keys = agentSpaceKeys(path, memory[id])
      for (const space of keys) {
        // A missing former layout must never be replaced by its parent's choice.
        const remembered = memory[id]?.[space]
        const layout = remembered ? own.find(c => c.key === remembered)
          : kehikkoOfSpace(memory, id, space, own) ?? (own.length === 1 ? own[0] : null)
        if (layout?.key) copy.run(space, id, layout.key)
        else db.query("insert into space_agents(project,key,at,conflict) values(?,?,0,1)").run(id, space)
      }
    }
  }).immediate()
}
