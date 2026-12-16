import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { nodeAt, type SpaceNode } from 'kehikot-module-protocol'

import { epicsDir } from '../server/base/hostData.ts'
import { editSpaces, spaceTreeView } from '../server/projects/spaces.ts'

/*
 * A project whose spaces have MOVED, NESTED and been RENAMED after something recorded where they were: the
 * fixture every space-resolving path is run against (`space-resolution.test.ts`).
 *
 * The bug class it is for: a record made before a change to the tree (a pin, an Inbox item's place, a
 * conversation's place, a step, a link) is resolved by the epic FILES instead of the tree, so a space that is
 * still there reads as gone or is named as it was. The reported one: a pin to a space moved up from a part to
 * the top could not be opened, because a space moved there keeps its id but has no epic file of its own.
 *
 * Every space below is made through the one writer (`editSpaces`), as the person's picker and `edit_space` do.
 * `before` is how a record made BEFORE the shifts names each space (its epic, its parts, its path); `now` is the
 * path and name the tree says after them. A resolver that reads the epic files will disagree with `now`.
 */

export interface Shifted {
  /** What was done to it, for a test's name. */
  how: string
  id: string
  /** As a record made before the shifts names it. */
  before: { epic: string; parts: string[]; space: string[] }
  /** Where the tree has it now, and what it is called now. */
  now: { path: string[]; name: string }
}

export interface ShiftedProject {
  root: string
  /** The project's name (its folder). */
  name: string
  spaces: Shifted[]
  /** A space the shifts removed, by how a record made before names it: every resolver must say it is gone. */
  gone: { id: string; before: { epic: string; parts: string[]; space: string[] } }
  tree: () => readonly SpaceNode[]
  /** Removes the folder. */
  drop: () => void
}

const epic = (slug: string, title: string, parts: { id: string; name: string }[] = []) => ({ slug, title, steps: [], parts })

function edit(root: string, asked: Parameters<typeof editSpaces>[1]): string[] {
  const done = editSpaces(root, asked)
  if (done.outcome === 'declined') throw new Error(`the fixture's edit was declined: ${JSON.stringify(asked)} — ${done.why}`)
  return done.path ?? []
}

/** Makes the project under a temporary folder. `name` is its folder's name. */
export function shiftedProject(name = 'Shifted'): ShiftedProject {
  const outer = mkdtempSync(join(tmpdir(), 'kehikko-shifted-'))
  const root = join(outer, name)
  mkdirSync(epicsDir(root), { recursive: true })
  const files: Record<string, unknown> = {
    thesis: epic('thesis', 'Thesis', [
      { id: 'methods', name: 'Methods' },
      { id: 'results', name: 'Results' },
    ]),
    auth: epic('auth', 'Auth', [{ id: 'login', name: 'Login' }]),
    billing: epic('billing', 'Billing'),
    draft: epic('draft', 'Draft'),
    archive: epic('archive', 'Archive', [{ id: 'old', name: 'Old' }]),
  }
  for (const [slug, body] of Object.entries(files)) writeFileSync(join(epicsDir(root), `${slug}.json`), JSON.stringify(body))

  /* Deeper than an epic and its parts: spaces no epic file names at all. */
  const invoices = edit(root, { create: { parent: ['billing'], name: 'Invoices', id: 'invoices' } })
  const pdf = edit(root, { create: { parent: invoices, name: 'PDF', id: 'pdf' } })
  const cover = edit(root, { create: { parent: ['draft'], name: 'Cover', id: 'cover' } })

  /* How each is named by a record made now, before anything moves. */
  const before = (path: string[]) => ({ epic: path[0]!, parts: path.length > 1 ? [path[1]!] : [], space: path })

  const spaces: Shifted[] = []
  const track = (how: string, path: string[], change: () => void) => {
    const was = before(path)
    change()
    spaces.push({ how, id: path.at(-1)!, before: was, now: { path: [], name: '' } })
  }

  /* The reported one: a part moved up to the top. It keeps its id, and has no epic file of its own. */
  track('a part moved up to the top', ['thesis', 'methods'], () => edit(root, { move: { path: ['thesis', 'methods'], parent: [] } }))
  /* A part moved to another epic. */
  track('a part moved under another epic', ['thesis', 'results'], () => edit(root, { move: { path: ['thesis', 'results'], parent: ['draft'] } }))
  /* A part moved deeper, under a space no epic file names. */
  track('a part moved deeper', ['auth', 'login'], () => edit(root, { move: { path: ['auth', 'login'], parent: invoices } }))
  /* A deep space moved to the top. */
  track('a deep space moved to the top', pdf, () => edit(root, { move: { path: pdf, parent: [] } }))
  /* A deep space renamed. */
  track('a deep space renamed', invoices, () => edit(root, { rename: { path: invoices, name: 'Bills' } }))
  /* An epic renamed. */
  track('an epic renamed', ['draft'], () => edit(root, { rename: { path: ['draft'], name: 'First draft' } }))
  /* A part renamed where it is. */
  track('a part renamed', cover, () => edit(root, { rename: { path: cover, name: 'Front cover' } }))
  /* An epic moved under another space: no longer at the top, its file still there. */
  track('an epic moved under another', ['auth'], () => edit(root, { move: { path: ['auth'], parent: ['billing'] } }))
  /* Something that stayed put, beside all this. */
  track('a part that stayed put', ['archive', 'old'], () => {})

  /* A space removed: every resolver must say THIS one is gone, so "never gone" is no way through. */
  const gone = { id: 'tmp', before: before(edit(root, { create: { parent: ['archive'], name: 'Tmp', id: 'tmp' } })) }
  edit(root, { remove: { path: ['archive', 'tmp'], confirm: true } })

  const tree = () => spaceTreeView(root)
  /* Where each is now, read off the tree (the truth for the tree's shape, `spaces.ts`). */
  const where = (nodes: readonly SpaceNode[], id: string, above: string[] = []): { path: string[]; name: string } | null => {
    for (const node of nodes) {
      if (node.id === id) return { path: [...above, id], name: node.name }
      const deeper = where(node.children, id, [...above, node.id])
      if (deeper) return deeper
    }
    return null
  }
  for (const one of spaces) {
    const found = where(tree(), one.id)
    if (!found || !nodeAt(tree(), found.path)) throw new Error(`the fixture lost ${one.id}`)
    one.now = found
  }

  return { root, name, spaces, gone, tree, drop: () => rmSync(outer, { recursive: true, force: true }) }
}
