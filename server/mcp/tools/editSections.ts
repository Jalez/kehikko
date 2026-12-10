import { nodeAt, spaceSaid, spaceAt, spacesSectionsParams, type SpaceSection } from 'kehikot-module-protocol'

import type { HeldNode } from '../../../src/shared/spaceHeld.ts'
import { editSpaces, rootSections, spaceTree } from '../../projects/spaces.ts'
import type { Door } from '../door.ts'

/**
 * `edit_space`'s sections (protocol 2.158.0): `sections: { space, act, … }`, one edit of the sections of a space (`[]`
 * or left out: Root) — the same edit a module asks with `spaces.sections`, made by the same writer (`editSpaces`) and
 * told the same way. And `create.section`: the section of its parent a new space goes in, checked before it is made.
 * Sections have no owner: any agent may make any of these edits.
 */

/** What edit_space's description says of sections. */
export const SECTIONS_SAID =
  'sections: { space?, act, name?, section?, after?, child? } — one edit of the sections a space groups its sub-spaces in '
  + '(space: its path, [] or left out for Root): act add { name, after? }, rename { section, name }, move { section, after '
  + '(null: first) }, remove { section } (its sub-spaces are left in none), or place { child, section (null: none) } to put '
  + 'one sub-space in a section. A map draws each section as a column. Sections have no owner: you, the person and any '
  + 'module may change them; the parent space’s conversation usually sets them. create takes section too: the id of '
  + 'the parent’s section the new space goes in.'

/** The JSON schema of `sections` in edit_space's arguments. */
export const SECTIONS_PROPERTY = {
  type: 'object',
  description: 'One edit of a space’s sections. act: add, rename, move, remove or place.',
  properties: {
    space: { type: 'array', items: { type: 'string' }, description: 'The space whose sections these are, by path; [] or left out for Root.' },
    act: { type: 'string', enum: ['add', 'rename', 'move', 'remove', 'place'] },
    name: { type: 'string' },
    section: { type: ['string', 'null'] },
    after: { type: ['string', 'null'] },
    child: { type: 'string', description: 'For place: the id of the sub-space to put in section.' },
  },
  required: ['act'],
} as const

/** A space's sections in words: `Now (now), Next (next)`, or that it has none. */
export function sectionsSaid(sections: readonly SpaceSection[]): string {
  return sections.length ? sections.map((one) => `${one.name} (${one.id})`).join(', ') : 'none'
}

/** The sections of a space as the tree stands (`[]`: Root's). */
function sectionsOf(root: string, space: readonly string[]): SpaceSection[] {
  return space.length ? ((nodeAt(spaceTree(root), space) as HeldNode | null)?.sections ?? []) : rootSections(root)
}

/** `sections` in edit_space: one edit, made and told. */
export function editSectionsAt(project: { id: number; path: string; name: string }, raw: unknown, door: Pick<Door, 'epicsChanged'>): { text: string; failed: boolean } {
  const parsed = spacesSectionsParams.safeParse({ space: [], ...(raw && typeof raw === 'object' ? raw : {}) })
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { text: `nothing was changed — sections.${issue?.path.join('.') || ''}: ${issue?.message ?? 'malformed'}. ${SECTIONS_SAID}`, failed: true }
  }
  const done = editSpaces(project.path, { sections: parsed.data })
  if (done.outcome === 'unchanged') return { text: 'Already so; nothing was changed.', failed: false }
  if (done.outcome !== 'changed') return { text: `nothing was changed — ${done.why}`, failed: true }
  door.epicsChanged(project.id)
  const space = parsed.data.space
  const where = space.length ? spaceSaid(spaceAt(done.tree, space) ?? space.map((id) => ({ id }))) : 'Root'
  return { text: `Done. The sections of ${where} in ${project.name} now: ${sectionsSaid(done.sectioned?.sections ?? [])}.`, failed: false }
}

/** `create.section`: why it cannot be the new space's section in `parent`, or null when it can (or none was asked). */
export function createSectionRefusal(root: string, parent: readonly string[], section: unknown): string | null {
  if (section === undefined || section === null) return null
  if (typeof section !== 'string') return 'create.section is the id of one of the parent’s sections.'
  const sections = sectionsOf(root, parent)
  return sections.some((one) => one.id === section) ? null : `${parent.length ? parent.join('/') : 'Root'} has no section ${section}; its sections: ${sectionsSaid(sections)}.`
}

/** After a create: the new space put in the section asked (already checked), by the same writer. The words to add, or ''. */
export function placeCreated(root: string, path: readonly string[], section: unknown): string {
  if (typeof section !== 'string' || !path.length) return ''
  const done = editSpaces(root, { sections: { act: 'place', space: path.slice(0, -1), child: path[path.length - 1]!, section } })
  return done.outcome === 'changed' || done.outcome === 'unchanged' ? ` It is in the section ${section}.` : ` It was not put in the section ${section}: ${done.why}`
}
