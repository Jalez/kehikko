import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'

import { Markdown } from '../src/canvas/ReleaseNotes.tsx'
import { mentions, noteChange } from '../src/host/noteChange.ts'
import { parseMarkdown, plainText, type Inline } from '../src/shared/markdown.ts'

const item = (line: string): Inline[] => {
  const [block] = parseMarkdown(line)
  if (block?.kind !== 'list') throw new Error('not a list')
  return block.items[0]!
}

describe('a change: its headline, and the detail after it', () => {
  test('the bold lead is the headline; the joiner is dropped from the detail', () => {
    const one = noteChange(item('- **Space runs chart.** Each space’s runs, drawn over time.'))
    expect(plainText(one.headline!)).toBe('Space runs chart.')
    expect(plainText(one.detail)).toBe('Each space’s runs, drawn over time.')
    expect(plainText(noteChange(item('- **Held port** — freed on restart.')).detail)).toBe('freed on restart.')
  })

  test('a headline alone has no detail; a bullet with no bold lead is all detail', () => {
    expect(noteChange(item('- **Held port on restart.**')).detail).toEqual([])
    const old = noteChange(item('- Reviewers who commented are shown as started.'))
    expect(old.headline).toBeNull()
    expect(plainText(old.detail)).toBe('Reviewers who commented are shown as started.')
  })

  test('a detail that names the person', () => {
    expect(mentions(item('- **A.** Thanks @Ada for it.'), 'ada')).toBe(true)
    expect(mentions(item('- **A.** Thanks @Ada for it.'), null)).toBe(false)
  })
})

describe("What's new: headlines first, the detail folded", () => {
  /* Each list item's markup, in order. */
  const items = (source: string, mark: string | null = null) => [...renderToStaticMarkup(<Markdown source={source} mark={mark} />).matchAll(/<li\b[^>]*>(.*?)<\/li>/gs)].map((one) => one[1]!)
  const text = (html: string) => html.replace(/<[^>]+>/g, '')

  test('each change shows its headline, its detail folded under it, whole and wrapping', () => {
    const long = 'A conversation that was already open can now use a module that was installed or updated after it started, without being restarted.'
    const html = renderToStaticMarkup(<Markdown source={`#### New\n\n- **Modules in open chats.** ${long}`} />)
    expect(html).not.toContain('truncate')
    const changes = items(`#### New\n\n- **Modules in open chats.** ${long}\n- **Held port on restart.**\n- An older line with no headline.`)
    expect(changes.length).toBe(3)
    const [folded, alone, old] = changes as [string, string, string]
    expect(folded).toMatch(/^<details class="group">/)
    expect(text(/<summary[^>]*>(.*?)<\/summary>/s.exec(folded)![1]!)).toBe('Modules in open chats.')
    const detail = /<p class="([^"]*)" data-note-detail="">(.*?)<\/p>/s.exec(folded)!
    expect(detail[1]).toContain('break-words')
    expect(text(detail[2]!)).toBe(long)
    expect(alone).not.toContain('<details')
    expect(text(alone)).toBe('Held port on restart.')
    expect(old).not.toContain('<strong')
    expect(text(old)).toBe('An older line with no headline.')
  })

  test('a change whose detail mentions the person opens on its own', () => {
    const [mine, other] = items('- **Review replies.** Thanks @ada for the report.\n- **Other.** Nothing for you.', 'ada') as [string, string]
    expect(mine).toMatch(/^<details class="group" open="">/)
    expect(mine).toMatch(/<mark[^>]*>@ada<\/mark>/)
    expect(other).toMatch(/^<details class="group">/)
  })
})
