import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

import { Inbox } from '../server/inbox/inbox.ts'
import { sayOnce } from '../server/inbox/machineHome.ts'
import { BY } from '../server/modules/retired.ts'
import { open } from '../server/projects/canvases.ts'
import { addProject } from '../server/projects/projects.ts'
import { HOST_LISTS } from '../src/shared/hostIds.ts'

/*
 * The class of the Inbox item seen three times (#909): something the host says about this COMPUTER, said in each
 * project, and the panel shows every project's items. A list is either about a project, or about the computer and
 * then said in ONE home (`machineHome`, `sayOnce`, or `holds` across projects). Every host list says which here,
 * and why; the source is held to it.
 */

type Scope = { scope: 'project' | 'machine' | 'both'; why: string }

/** Every list the host writes, and what its items are about. A new list fails until it is placed here. */
const SCOPES: Record<(typeof HOST_LISTS)[number], Scope> = {
  kehikko: { scope: 'both', why: 'a project’s own lines (its move to the tree, a module’s update in it), and lines about this computer said once (`sayOnce`)' },
  'kehikko.modules': { scope: 'machine', why: 'retired modules still installed: one offer and its lines, in one home (`retired.ts`)' },
  'kehikko.trackers': { scope: 'project', why: 'a project’s tracker sources and what they say' },
  'kehikko.notices': { scope: 'project', why: 'the project’s notice board' },
  'kehikko.settings': { scope: 'machine', why: 'the agent setup’s lines and trouble, in one home (`settingsInbox.ts`)' },
  'kehikko.whatsnew': { scope: 'machine', why: 'a release mentioning the person: told once, `holds` across every project (`whatsNewMentions.ts`)' },
  'kehikko.starts': { scope: 'project', why: 'starts made in the project' },
  'kehikko.clearing': { scope: 'project', why: 'the project’s clearing of finished work' },
  'kehikko.orchestrator': { scope: 'project', why: 'a parent space’s news, in its project' },
  'kehikko.spaces': { scope: 'project', why: 'the project’s spaces' },
  'kehikko.worktrees': { scope: 'project', why: 'the project’s checkouts' },
  'kehikko.tree': { scope: 'project', why: 'the project’s move to the tree' },
  'kehikko.restarts': { scope: 'project', why: 'an agent conversation’s restart, in the project it runs in' },
  'kehikko.uninstalls': { scope: 'machine', why: 'an agent module uninstalled from this computer: one item with Reinstall, in one home (`agentUninstalls.ts`)' },
  'kehikko.batches': { scope: 'project', why: 'a batch of the project’s tracker items' },
  'kehikko.connect': { scope: 'project', why: 'what a connected app delivered to the project (`connect/deliver.ts`)' },
  'kehikko.decisions': { scope: 'project', why: 'the open decisions of the project’s plans (`planDecisions.ts`)' },
  'kehikko.recovery': { scope: 'machine', why: 'a module that keeps failing to come back on this computer: one item each, in one home (`recoveryInbox.ts`)' },
}

const repo = join(import.meta.dir, '..')
function sources(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...sources(path))
    else if (/\.tsx?$/.test(name)) out.push(path)
  }
  return out
}
const server = sources(join(repo, 'server'))

/** The body of the block opened at `from` (the index of its `{`). */
function block(text: string, from: number): string {
  let depth = 0
  for (let at = from; at < text.length; at++) {
    if (text[at] === '{') depth++
    else if (text[at] === '}' && --depth === 0) return text.slice(from, at + 1)
  }
  return text.slice(from)
}

describe('a machine-level Inbox item is said once, across every project', () => {
  test('every list the host writes says whether it is about a project or this computer', () => {
    expect(Object.keys(SCOPES).sort()).toEqual([...HOST_LISTS].sort())
  })

  test('nothing is said to the Inbox in a loop over every project: a fact about this computer is said in one home', () => {
    const found: string[] = []
    for (const path of server) {
      const text = readFileSync(path, 'utf8')
      for (const loop of text.matchAll(/for \(const \w+ of listProjects\([^)]*\)[^)]*\)\s*\{/g)) {
        const body = block(text, loop.index! + loop[0].length - 1)
        if (/\.(notice|report)\(/.test(body)) found.push(`${relative(repo, path)}:${text.slice(0, loop.index).split('\n').length}`)
      }
      for (const each of text.matchAll(/listProjects\([^)]*\)\s*\.(?:forEach|map|flatMap)\(/g)) {
        const rest = text.slice(each.index!, each.index! + 600)
        if (/\.(notice|report)\(/.test(rest.split('\n').slice(0, 8).join('\n'))) found.push(`${relative(repo, path)}:${text.slice(0, each.index).split('\n').length}`)
      }
    }
    expect(found, 'said in every project’s Inbox: use sayOnce (server/inbox/machineHome.ts), or say why it is about each project').toEqual([])
  })

  test('every writer of a list about this computer says it in one home', () => {
    const machine = new Set(Object.entries(SCOPES).filter(([, one]) => one.scope === 'machine').map(([list]) => list))
    /* The names each list is spelled by: `export const X = 'kehikko.…'`, wherever it is. */
    const named = new Map<string, string>()
    for (const path of [...server, ...sources(join(repo, 'src'))]) {
      for (const m of readFileSync(path, 'utf8').matchAll(/export const (\w+)(?::[^=]+)? = '(kehikko(?:\.[a-z]+)?)'/g)) if (machine.has(m[2]!)) named.set(m[1]!, m[2]!)
    }
    expect(named.size).toBeGreaterThanOrEqual(machine.size)
    const lonely: string[] = []
    for (const path of server) {
      const text = readFileSync(path, 'utf8')
      if (!/\.(notice|report)\(/.test(text)) continue
      const writes = [...named].filter(([name]) => new RegExp(`\\.(notice|report)\\([^,]+,\\s*${name}\\b`).test(text)).map(([, list]) => list)
      if (writes.length && !/machineHome|sayOnce|\.holds\(/.test(text)) lonely.push(`${relative(repo, path)} (${writes.join(', ')})`)
    }
    expect(lonely, 'a list about this computer written without one home').toEqual([])
  })

  test('sayOnce: one line, in one project, whichever the person looks at, and none with no project', () => {
    const db = open(':memory:')
    const ids = ['a', 'b', 'c'].map((name) => {
      const made = addProject(db, mkdtempSync(join(tmpdir(), 'kehikko-once-')), name)
      if (!made.ok) throw new Error('no project')
      return made.project.id
    })
    const inbox = new Inbox(db)
    const changed: number[] = []
    let where: number[] = [...ids]
    const deps = { inbox, where: () => where, changed: (project: number) => void changed.push(project) }
    sayOnce(deps, BY, 'The installed copy of a module was moved back to 1.2.0.')
    const said = (label: string) => ids.flatMap((id) => inbox.all(id)).filter((one) => one.label === label)
    expect(said('The installed copy of a module was moved back to 1.2.0.')).toHaveLength(1)
    expect(changed).toEqual([ids[0]!])
    where = [ids[2]!]
    sayOnce(deps, BY, 'A new version did not start.', 'low')
    expect(said('A new version did not start.')).toHaveLength(1)
    expect(inbox.all(ids[2]!).map((one) => [one.label, one.state, one.priority])).toEqual([['A new version did not start.', 'done', 'low']])
    where = []
    sayOnce(deps, BY, 'Nowhere to say it.')
    expect(said('Nowhere to say it.')).toHaveLength(0)
  })
})
