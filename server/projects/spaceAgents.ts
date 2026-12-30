import type { Database } from 'bun:sqlite'
import { statSync } from 'node:fs'
import { readSpaces } from './spacesFile.ts'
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
  db.transaction(() => {
    const first = !db.query("select 1 from sqlite_master where type='table' and name='space_agents'").get()
    db.exec(`create table if not exists pending_space_agents (
      project integer primary key references projects(id) on delete cascade, bindings text not null)`)
    if (first) db.exec(`create table space_agents (
      project integer not null references projects(id) on delete cascade,
      key text not null, primary_module text, secondary_module text,
      later text not null default '[]', at integer not null, conflict integer not null default 0,
      primary key(project,key))`)
    if (!db.query("select 1 from pragma_table_info('space_agents') where name = 'tertiary_module'").get()) {
      db.exec('alter table space_agents add column tertiary_module text')
    }
    const copy = db.query(`insert or ignore into space_agents(project,key,primary_module,secondary_module,tertiary_module,later,at)
      select project,?,primary_module,secondary_module,tertiary_module,later,at from kehikko_settings where project=? and key=?`)
    const memory = layouts.all()
    const canvases = listCanvases(db)
    const source = first ? 'kehikko_settings' : 'pending_space_agents'
    for (const {id, path} of db.query<{id:number;path:string},[]>(`select id,path from projects where id in (select project from ${source})`).all()) {
      const own = canvases.filter(c => c.project === id)
      const pending = db.query<{bindings:string},[number]>('select bindings from pending_space_agents where project=?').get(id)
      // Freeze the inherited layout too. The person may swap layouts before the drive returns.
      const bindings: Record<string,string|null> = pending ? JSON.parse(pending.bindings) :
        { '': own.length === 1 ? own[0]!.key : null, ...memory[id] }
      const available = treeAvailable(path)
      if (!available && !pending) db.query('insert into pending_space_agents values (?,?)').run(id, JSON.stringify(bindings))
      const keys = available ? agentSpaceKeys(path, memory[id]) : Object.keys(bindings)
      for (const space of keys) {
        let parent = space
        while (parent && !Object.hasOwn(bindings, parent)) parent = parent.split('/').slice(0,-1).join('/')
        const layout = bindings[parent]
        if (layout && own.some(c => c.key === layout)) {
          if (copy.run(space, id, layout).changes) continue
          // An empty snapshot also protects later edits and distinguishes known spaces while offline.
          db.query('insert or ignore into space_agents(project,key,at) values(?,?,0)').run(id, space)
        } else db.query('insert or ignore into space_agents(project,key,at,conflict) values(?,?,0,1)').run(id, space)
      }
      if (available && pending) db.query('delete from pending_space_agents where project=?').run(id)
    }
  }).immediate()
}

function treeAvailable(path: string): boolean {
  try {
    return statSync(path).isDirectory() && readSpaces(path).state !== 'unreadable'
  } catch {
    return false
  }
}
