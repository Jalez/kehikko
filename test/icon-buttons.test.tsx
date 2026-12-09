import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'

import { IconButton } from '../src/canvas/IconButton.tsx'

/*
 * Every button on the host page that is only an icon is drawn by ONE component, `IconButton`
 * (`src/canvas/IconButton.tsx`), which requires its words and gives them as both its tooltip and its accessible name.
 * This reads every page source and fails on an icon-only button drawn any other way: a `Button` sized as an icon, or
 * a `<button>`, `<Button>` or `role="button"` span whose only content is an icon. A span handed to an
 * `<IconButton asChild>` is drawn by it, and passes.
 */
const ROOT = join(import.meta.dir, '..')
const SRC = join(ROOT, 'src')

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === 'ui' ? [] : sources(path)
    return path.endsWith('.tsx') ? [path] : []
  })
}

/** The index of the `>` that ends the tag opened at `from`, skipping what is inside braces and strings. */
function endOfTag(text: string, from: number): number {
  let depth = 0
  for (let i = from; i < text.length; i += 1) {
    const c = text[i]
    if (c === '{') depth += 1
    else if (c === '}') depth -= 1
    else if (depth === 0 && (c === '"' || c === "'")) i = text.indexOf(c, i + 1)
    else if (c === '>' && depth === 0) return i
  }
  return -1
}

/** Every tag with its attributes taken out: `<Icon className="x" />` is `<Icon/>`, so attribute words are not text. */
function bareTags(body: string): string {
  let out = ''
  let i = 0
  while (i < body.length) {
    const open = /<\/?[A-Za-z][\w.]*/y
    open.lastIndex = i
    const m = body[i] === '<' ? open.exec(body) : null
    if (!m) {
      out += body[i]
      i += 1
      continue
    }
    const end = endOfTag(body, i + m[0].length)
    if (end < 0) return out + body.slice(i)
    out += `${m[0]}${body[end - 1] === '/' ? '/' : ''}>`
    i = end + 1
  }
  return out
}

/** Whether what a button holds says anything in words, rather than only drawing an icon. */
function saysWords(body: string): boolean {
  const bare = bareTags(body.replace(/\{\/\*[\s\S]*?\*\/\}/g, ''))
  const letters = /[\p{L}\p{N}…?]/u
  const quoted = /(['"`])(?:(?!\1).)*\p{L}(?:(?!\1).)*\1/u
  let outside = ''
  for (let i = 0; i < bare.length; i += 1) {
    if (bare[i] !== '{') {
      outside += bare[i]
      continue
    }
    /* A brace group, whole. */
    let depth = 0
    let j = i
    for (; j < bare.length; j += 1) {
      if (bare[j] === '{') depth += 1
      else if (bare[j] === '}' && (depth -= 1) === 0) break
    }
    const inner = bare.slice(i + 1, j)
    i = j
    if (quoted.test(inner)) return true
    if (inner.includes('<')) {
      /* A choice of elements: words only where an element holds text, or an expression, of its own. */
      if (/>[^<>]*[\p{L}\p{N}][^<>]*</u.test(inner)) return true
    } else if (!/^\s*(?:null|undefined|false|true)?\s*$/.test(inner)) return true /* a value, drawn as text */
  }
  return letters.test(outside.replace(/<[^<>]*>/g, ''))
}

interface Found {
  at: string
  what: string
}

export function iconOnlyButtons(file: string, text: string): Found[] {
  const found: Found[] = []
  const at = (index: number) => `${relative(ROOT, file)}:${text.slice(0, index).split('\n').length}`
  for (const m of text.matchAll(/<(button|Button|span)\b/g)) {
    const tag = m[1]!
    const end = endOfTag(text, m.index! + m[0].length)
    const opening = text.slice(m.index!, end + 1)
    if (tag === 'Button' && /\bsize=(?:"icon"|\{[^}]*'icon'[^}]*\})/.test(opening)) {
      found.push({ at: at(m.index!), what: 'a Button sized as an icon' })
      continue
    }
    if (opening.endsWith('/>')) continue
    if (tag === 'span' && !opening.includes('role="button"')) continue
    /* Its closing tag, at the same depth. */
    let depth = 1
    let from = end + 1
    let close = -1
    const tags = new RegExp(`<${tag}\\b|</${tag}>`, 'g')
    while (depth > 0) {
      tags.lastIndex = from
      const next = tags.exec(text)
      if (!next) break
      if (next[0].startsWith('</')) {
        depth -= 1
        close = next.index
        from = next.index + next[0].length
      } else {
        const own = endOfTag(text, next.index + next[0].length)
        if (text[own - 1] !== '/') depth += 1
        from = own + 1
      }
    }
    if (depth > 0) continue
    const body = text.slice(end + 1, close)
    if (!/<[A-Z][\w.]*\b[^<>]*\/>/.test(body) || saysWords(body)) continue
    if (/<IconButton\b[^<]*\basChild\b[^<]*>\s*$/.test(text.slice(Math.max(0, m.index! - 300), m.index!))) continue
    found.push({ at: at(m.index!), what: `a ${tag === 'span' ? 'role="button" span' : `<${tag}>`} holding only an icon` })
  }
  return found
}

describe('IconButton', () => {
  const X = () => <svg data-icon="x" />
  test('its words are its name, and more is its description; no native title', () => {
    const html = renderToStaticMarkup(
      <IconButton label="close the panel" about="It comes back from the bar." className="size-6">
        <X />
      </IconButton>,
    )
    expect(html).toContain('aria-label="close the panel"')
    expect(html).toContain('aria-description="It comes back from the bar."')
    expect(html).toContain('type="button"')
    expect(html).toContain('size-6')
    expect(html).not.toContain('title=')
  })

  test('disabled, it sits in a wrapper so its tooltip still opens; bare, it keeps only its own classes', () => {
    const flat = renderToStaticMarkup(
      <IconButton label="remove" disabled>
        <X />
      </IconButton>,
    )
    expect(flat).toMatch(/^<span[^>]*class="inline-flex shrink-0"[^>]*><button/)
    const bare = renderToStaticMarkup(
      <IconButton look="bare" label="fold" className="text-muted-foreground">
        <X />
      </IconButton>,
    )
    expect(bare).toMatch(/^<button[^>]*class="text-muted-foreground"/)
    expect(bare).toContain('type="button"')
  })

  test('as a row’s small press it stays the element it is given', () => {
    const html = renderToStaticMarkup(
      <IconButton asChild label="rename x" shortcut="F2">
        <span role="button" tabIndex={-1}>
          <X />
        </span>
      </IconButton>,
    )
    expect(html).toMatch(/^<span[^>]*role="button"/)
    expect(html).toContain('aria-label="rename x"')
    expect(html).not.toContain('<button')
  })
})

describe('icon-only buttons', () => {
  test('the check sees what it is for, and passes what it is not', () => {
    const one = (text: string) => iconOnlyButtons('/x.tsx', text).map((f) => f.what)
    expect(one('<Button variant="ghost" size="icon" aria-label="x"><X /></Button>')).toEqual(['a Button sized as an icon'])
    expect(one("<Button size={on ? 'sm' : 'icon'}><X /></Button>")).toEqual(['a Button sized as an icon'])
    expect(one('<button type="button" aria-label="close" title="close"><X className="size-3" /></button>')).toEqual(['a <button> holding only an icon'])
    expect(one('<span role="button" aria-label="a"><Pencil /></span>')).toEqual(['a role="button" span holding only an icon'])
    expect(one('<button>{on ? <A /> : <B />}</button>')).toEqual(['a <button> holding only an icon'])
    /* Words beside the icon, in any form, are a labelled button. */
    expect(one('<button><X /> Close</button>')).toEqual([])
    expect(one("<Button>{busy ? <><Spin /> Checking…</> : 'Check'}</Button>")).toEqual([])
    expect(one('<button><X />{label}</button>')).toEqual([])
    expect(one('<Button><X /><span>{current ?? item.label}</span></Button>')).toEqual([])
    expect(one('<IconButton asChild label="a"><span role="button"><Pencil /></span></IconButton>')).toEqual([])
    expect(one('<IconButton label="close"><X /></IconButton>')).toEqual([])
  })

  test('every icon-only button on the host page is an IconButton', () => {
    const found = sources(SRC)
      .filter((file) => !file.endsWith('IconButton.tsx'))
      .flatMap((file) => iconOnlyButtons(file, readFileSync(file, 'utf8')))
    expect(found.map((one) => `${one.at}: ${one.what}`)).toEqual([])
  })
})
