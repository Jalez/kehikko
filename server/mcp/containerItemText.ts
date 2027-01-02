import { HEADER_MENUS, meterSaid, type FooterItem, type HeaderItem } from 'kehikot-module-protocol'

import { agentStanding, MENU_TITLES } from '../../src/shared/header.ts'
import { quoted } from './words.ts'

/**
 * One header item, as one line: its id, what kind of thing it is and in which
 * menu, how it stands now, and which of the three cases an agent is in.
 *
 * Options are listed by id only for an item an agent may press — those are
 * what `value` takes. For the rest a count is the whole of what is useful,
 * and forty section titles a line is forty strings a stranger wrote.
 */
export function itemText(item: HeaderItem, pinned = false): string {
  const standing = agentStanding(item)
  const state =
    item.kind === 'switch'
      ? `on ${item.value}${standing === 'agents' ? `, one of ${item.options.map((o) => o.id).join(', ')}` : ` of ${item.options.length}`}`
      : item.kind === 'toggle'
        ? item.checked
          ? 'on'
          : 'off'
        : item.kind === 'go'
          ? standing === 'agents'
            ? `to one of ${item.options.map((o) => o.id).join(', ')}`
            : `${item.options.length} ${item.options.length === 1 ? 'place' : 'places'}`
          : [
              item.state === 'busy' ? 'running' : item.state === 'failed' ? 'the last run failed' : 'idle',
              item.result ? `last came to ${quoted(item.result)}` : null,
              item.disabled ? `cannot be run now: ${quoted(item.disabled)}` : null,
            ]
              .filter((part): part is string => part !== null)
              .join(', ')
  const who =
    standing === 'agents'
      ? 'An agent may press it.'
      : standing === 'tool'
        ? `Not pressed here: the module’s own tool ${quoted(item.tool ?? '')} does this.`
        : item.kind === 'run' && item.confirm
          ? 'The person’s: it takes their second press.'
          : 'The person’s.'
  return `${item.id} — ${item.kind} ${quoted(item.label)} in ${MENU_TITLES[HEADER_MENUS[item.kind]]}${pinned ? ' (pinned: a button in the container header)' : ''}: ${state}. ${who}`
}

/**
 * One footer item (protocol 2.38.0), as one line: a text or a meter says what
 * it says; a pressable item is the header's line, said to be in the footer.
 */
export function footerItemText(item: FooterItem): string {
  const level = 'level' in item && item.level !== 'normal' ? ` (${item.level})` : ''
  if (item.kind === 'text') return `${item.id} — text in the footer: ${quoted(item.text)}${level}.`
  if (item.kind === 'meter') return `${item.id} — meter ${quoted(item.label)} in the footer: ${quoted(meterSaid(item))}${level}.`
  if (item.kind === 'input') {
    return `${item.id} — field ${quoted(item.label)} in the footer: holds ${item.value ? quoted(item.value) : 'nothing'}. ${
      item.agents ? 'An agent may submit text into it (press_item with text).' : 'The person’s.'
    }`
  }
  return itemText(item as unknown as HeaderItem).replace(/ in (View|Go|Run):/, ' in the footer:')
}
