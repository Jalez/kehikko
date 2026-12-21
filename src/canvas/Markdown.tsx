import { Fragment, type ReactNode } from 'react'
import { Separator } from '@/components/ui/separator.tsx'
import { isBuiltFrom, isWorksWithSentence, parseMarkdown, plainText, type Block, type Inline } from '@/shared/markdown.ts'
import { markedPieces } from '@/shared/whatsNewMentions.ts'
import { openExternal } from '@/host/releaseNotes.ts'
import { NoteItem } from './NoteItem.tsx'

/** Release notes drawn from the safe subset. Every leaf is a string child; nothing is set as HTML. */
export function Markdown({
  source,
  withoutWorksWith = false,
  mark = null,
}: {
  source: string
  withoutWorksWith?: boolean
  /** A handle whose mentions (`@login`) are marked: the words as they are, in a `<mark>`, never markup. */
  mark?: string | null
}) {
  const blocks = parseMarkdown(source).filter(
    (block) =>
      !(withoutWorksWith && ((block.kind === 'paragraph' && isWorksWithSentence(plainText(block.children))) || (block.kind === 'small' && isBuiltFrom(plainText(block.children))))),
  )
  return <div data-reading="" className="release-notes space-y-2 pb-3 leading-relaxed">{blocks.map((block, i) => drawBlock(block, i, mark))}</div>
}

function drawBlock(block: Block, key: number, mark: string | null = null): ReactNode {
  const drawInline = (nodes: readonly Inline[]) => drawInlineMarked(nodes, mark)
  switch (block.kind) {
    case 'heading': {
      const size = block.level <= 2 ? 'text-sm font-semibold' : 'text-[13px] font-semibold'
      const Tag = (`h${Math.min(6, block.level + 2)}` as 'h3' | 'h4' | 'h5' | 'h6')
      return (
        <Tag key={key} className={`${size} pt-1`}>
          {drawInline(block.children)}
        </Tag>
      )
    }
    case 'paragraph':
      return <p key={key}>{drawInline(block.children)}</p>
    case 'list': {
      const List = block.ordered ? 'ol' : 'ul'
      return (
        <List key={key} className={`${block.ordered ? 'list-decimal' : 'list-disc'} space-y-1 pl-5`}>
          {block.items.map((item, i) => (block.ordered ? <li key={i}>{drawInline(item)}</li> : <NoteItem key={i} item={item} mark={mark} draw={drawInline} />))}
        </List>
      )
    }
    case 'code':
      return (
        <pre key={key} className="bg-muted overflow-auto rounded-md p-2 font-mono text-xs">
          {block.text}
        </pre>
      )
    case 'small':
      return (
        <p key={key} className="text-muted-foreground pt-1 text-[11px]">
          {drawInline(block.children)}
        </p>
      )
    case 'rule':
      return <Separator key={key} />
  }
}

function drawInlineMarked(nodes: readonly Inline[], mark: string | null): ReactNode {
  const drawInline = (children: readonly Inline[]) => drawInlineMarked(children, mark)
  return nodes.map((node, i) => {
    switch (node.kind) {
      case 'text':
        return mark ? (
          <Fragment key={i}>
            {markedPieces(node.text, mark).map((piece, j) =>
              piece.mark ? (
                <mark key={j} data-mention className="bg-primary/15 text-foreground rounded px-0.5 font-medium">
                  {piece.text}
                </mark>
              ) : (
                <Fragment key={j}>{piece.text}</Fragment>
              ),
            )}
          </Fragment>
        ) : (
          <Fragment key={i}>{node.text}</Fragment>
        )
      case 'strong':
        return <strong key={i}>{drawInline(node.children)}</strong>
      case 'em':
        return <em key={i}>{drawInline(node.children)}</em>
      case 'code':
        return (
          <code key={i} className="bg-muted rounded px-1 py-0.5 font-mono text-[12px]">
            {node.text}
          </code>
        )
      case 'link':
        return (
          <a
            key={i}
            href={node.href}
            rel="noreferrer noopener"
            target="_blank"
            className="text-foreground underline underline-offset-2"
            onClick={(event) => {
              event.preventDefault()
              openExternal(node.href)
            }}
          >
            {drawInline(node.children)}
          </a>
        )
    }
  })
}
