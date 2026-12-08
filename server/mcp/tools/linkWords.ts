import { SHARES_MEANS, findSpace, sharesOf, spaceSaid, type SpaceLinkBy } from 'kehikot-module-protocol'

import { keyOf } from '../../../src/shared/spaces.ts'
import type { Project } from '../../projects/projects.ts'
import { readSpaceLinks } from '../../projects/spaceLinks.ts'
import { spaceTree } from '../../projects/spaces.ts'

/**
 * The lines `read_canvas` and `my_place` say of a space's links (protocol 2.121.0): what it waits for and blocks, whom
 * it shares with (by a link, and its siblings by rule), and what shares means. Read from the links file; a module that
 * reads the spaces' map (`spaces.links`) shows them all, and links two spaces for an agent through its own tools.
 */
export function linkWords(project: Pick<Project, 'path'>, space: readonly string[] | null | undefined): string {
  const read = readSpaceLinks(project.path)
  if (!read.ok) return read.why
  const links = read.file.links
  if (!space?.length) return links.length ? `This project has ${links.length} link${links.length === 1 ? '' : 's'} between spaces.` : ''
  const tree = spaceTree(project.path)
  const name = (ids: readonly string[]) => {
    const found = findSpace(tree, { ids })
    return found.ok ? `${spaceSaid(found.path)} (${ids.join('/')})` : ids.join('/')
  }
  const here = keyOf(space)
  const whose = (by: SpaceLinkBy | undefined) => (by ? `an agent’s, ${by.name}` : 'the person’s')
  const waits = links.filter((one) => one.kind === 'blocks' && keyOf(one.to) === here).map((one) => `${name(one.from)} (${whose(one.by)})`)
  const blocks = links.filter((one) => one.kind === 'blocks' && keyOf(one.from) === here).map((one) => `${name(one.to)} (${whose(one.by)})`)
  const shared = sharesOf(tree, links, space)
  const byLink = shared.filter((one) => one.how === 'link').map((one) => name(one.space))
  const siblings = shared.filter((one) => one.how === 'sibling').map((one) => name(one.space))
  const parts = [
    waits.length ? `it waits for ${waits.join(', ')}` : '',
    blocks.length ? `it blocks ${blocks.join(', ')}` : '',
    byLink.length ? `it shares with ${byLink.join(', ')} by a link` : '',
    siblings.length ? `it shares with its sibling sub-spaces ${siblings.join(', ')}` : '',
  ].filter(Boolean)
  if (!parts.length) return ''
  return `Links of this space: ${parts.join('; ')}. ${SHARES_MEANS}`
}
