import { CANVAS_ROWS, COLUMNS } from '@/shared/fit.ts'
import { BUILT_IN_LAYOUTS } from '@/shared/layouts.ts'
import type { CSSProperties } from 'react'
import { Art } from './Art.tsx'

export const box = 'fill-card stroke-border'
export const strong = 'fill-primary/15 stroke-primary'
export const line = 'fill-muted-foreground/35'
export const head = 'fill-muted-foreground/25'

/** A delay for a CSS animation, as a style. */
export const after = (seconds: number): CSSProperties => ({ animationDelay: `${seconds}s` })

/** A container: a box with a header strip, the way a kehikko draws one. */
export function Pane({
  x,
  y,
  w,
  h,
  className = box,
  header = head,
  style,
}: {
  x: number
  y: number
  w: number
  h: number
  className?: string
  header?: string
  style?: CSSProperties
}) {
  return (
    <g className="ia-pop" style={style}>
      <rect x={x} y={y} width={w} height={h} rx="4" className={className} strokeWidth="1.25" />
      <rect x={x} y={y} width={w} height="7" rx="3.5" className={header} />
    </g>
  )
}

export function Rows({ x, y, widths, gap = 9, className = line }: { x: number; y: number; widths: number[]; gap?: number; className?: string }) {
  return (
    <>
      {widths.map((w, i) => (
        <rect key={i} x={x} y={y + i * gap} width={w} height="4" rx="2" className={className} />
      ))}
    </>
  )
}

/**
 * Spaces, in one loop of about nine seconds (`.ia-sp-*` in `index.css`): a
 * piece of work with three boxes in it turns into a tree of spaces that goes
 * deeper; a kehikko moves into the deepest space; the breadcrumb that says
 * where you are appears in the bar. Every element's own style is the final
 * frame, so with reduced motion the picture stands at the tree, the kehikko in
 * its space and the breadcrumb.
 */
export function SpacesArt() {
  /* The tree, left to right by depth: [x, y] of each space's box. */
  const W = 56
  const H = 15
  const root: [number, number] = [20, 76]
  const kids: [number, number][] = [
    [98, 42],
    [98, 76],
    [98, 110],
  ]
  const grand: [number, number][] = [
    [176, 64],
    [176, 92],
  ]
  const deep: [number, number] = [254, 92]
  const link = (from: [number, number], to: [number, number]) => {
    const [x1, y1] = [from[0] + W, from[1] + H / 2]
    const [x2, y2] = [to[0], to[1] + H / 2]
    const mid = (x1 + x2) / 2
    return `M${x1} ${y1} C ${mid} ${y1}, ${mid} ${y2}, ${x2} ${y2}`
  }
  const node = (at: [number, number], className = box, width = W) => (
    <>
      <rect x={at[0]} y={at[1]} width={width} height={H} rx="4" className={className} strokeWidth="1.25" />
      <rect x={at[0] + 7} y={at[1] + 5.5} width={width * 0.55} height="4" rx="2" className="fill-foreground/45" />
    </>
  )
  return (
    <Art label="a piece of work with boxes inside it becoming a tree of spaces inside spaces; a kehikko moves into the deepest space, and the breadcrumb in the bar shows the path to it">
      {/* Before: one piece of work, three boxes in it. */}
      <g className="ia-sp-old" data-spaces-frame="before">
        <rect x="56" y="40" width="208" height="92" rx="6" className={strong} strokeWidth="1.5" />
        <rect x="68" y="50" width="70" height="5" rx="2.5" className="fill-foreground/55" />
        {[70, 134, 198].map((x) => (
          <g key={x}>
            <rect x={x} y="68" width="52" height="50" rx="4" className={box} strokeWidth="1.25" />
            <rect x={x + 8} y="78" width="30" height="4" rx="2" className={line} />
          </g>
        ))}
      </g>
      {/* After: spaces inside spaces, as deep as the work goes. */}
      <g className="ia-sp-tree" data-spaces-frame="tree">
        {kids.map((kid) => (
          <path key={`l${kid[1]}`} d={link(root, kid)} className="stroke-muted-foreground/50 fill-none" strokeWidth="1.25" />
        ))}
        {node(root, strong)}
        {kids.map((kid) => (
          <g key={kid[1]}>{node(kid)}</g>
        ))}
      </g>
      <g className="ia-sp-deep" data-spaces-frame="deeper">
        {grand.map((one) => (
          <path key={`l${one[1]}`} d={link(kids[1]!, one)} className="stroke-muted-foreground/50 fill-none" strokeWidth="1.25" />
        ))}
        {grand.map((one) => (
          <g key={one[1]}>{node(one)}</g>
        ))}
      </g>
      <g className="ia-sp-deeper" data-spaces-frame="deepest">
        <path d={link(grand[1]!, deep)} className="stroke-muted-foreground/50 fill-none" strokeWidth="1.25" />
        {node(deep, strong, 50)}
      </g>
      {/* A kehikko — modules side by side — moving into that space. */}
      <g className="ia-sp-card" data-spaces-frame="kehikko">
        <rect x="256" y="114" width="46" height="30" rx="3" className="fill-card stroke-primary" strokeWidth="1.25" />
        <rect x="259" y="117" width="16" height="24" rx="1.5" className="fill-primary/25" />
        <rect x="278" y="117" width="21" height="11" rx="1.5" className="fill-primary/25" />
        <rect x="278" y="130" width="21" height="11" rx="1.5" className="fill-primary/25" />
      </g>
      {/* The breadcrumb in the bar: the path to where you are. */}
      <g className="ia-sp-crumb" data-spaces-frame="breadcrumb">
        <rect x="20" y="8" width="200" height="20" rx="4" className={box} strokeWidth="1.25" />
        <text x="30" y="21.5" className="fill-foreground" fontSize="8.5" fontWeight="500">
          Project › Space › Space › Space
        </text>
        <path d="M206 16 l3 3 l3 -3" className="stroke-muted-foreground fill-none" strokeWidth="1.3" strokeLinecap="round" />
      </g>
    </Art>
  )
}

/** The five ways of working, and the built-in layout each starts from. */
export const WAYS = ['design', 'research', 'development', 'review', 'learning'] as const

const PILL_FONT = 8
/** Width of the picture the pills sit in (the `viewBox` of `Art`), the room kept at each end, and between pills. */
const PILL_ROW = { width: 320, edge: 14, gap: 10, perChar: 4.6, padding: 7 }

/**
 * The layout name pills: each as wide as its name needs plus padding, a fixed
 * gap between, the row centred. Sized to the text (not five equal boxes), so
 * "Development" has the room it needs; the whole picture scales down as one at
 * narrow widths, so nothing can overlap there either.
 */
export function pillRow(names: readonly string[]): { x: number; width: number }[] {
  const widths = names.map((name) => Math.round((name.length * PILL_ROW.perChar + PILL_ROW.padding * 2) * 10) / 10)
  const total = widths.reduce((sum, one) => sum + one, 0) + PILL_ROW.gap * (names.length - 1)
  let x = Math.max(PILL_ROW.edge, (PILL_ROW.width - total) / 2)
  return widths.map((width) => {
    const at = { x, width }
    x += width + PILL_ROW.gap
    return at
  })
}

/** "A kehikko for every way you work": the five layouts in turn, each name lit while its picture shows. */
export function WaysArt() {
  const layouts = WAYS.map((id) => BUILT_IN_LAYOUTS.find((one) => one.id === id)!)
  const pills = pillRow(layouts.map((one) => one.name)).map((pill, i) => ({ ...pill, layout: layouts[i]! }))
  /* The canvas the schematics are drawn on: `COLUMNS` by `CANVAS_ROWS` into 190 by 100. */
  const X = 65
  const Y = 12
  const cw = 190 / COLUMNS
  const rh = 100 / CANVAS_ROWS
  return (
    <Art label="design, research, development, review and learning, each with its own layout">
      <rect x={X - 4} y={Y - 4} width="198" height="108" rx="6" className="fill-background stroke-border" strokeWidth="1.25" />
      {layouts.map((layout, i) => (
        <g key={layout.id} className={i === 0 ? 'ia-cycle ia-first' : 'ia-cycle'} style={after(i * 2)} data-way={layout.id}>
          {layout.containers.map((c) => (
            <g key={c.module}>
              <rect
                x={X + c.x * cw + 1.5}
                y={Y + c.y * rh + 1.5}
                width={c.w * cw - 3}
                height={c.h * rh - 3}
                rx="3"
                className={c.optional ? 'fill-card stroke-muted-foreground/50' : box}
                strokeDasharray={c.optional ? '3 2' : undefined}
                strokeWidth="1"
              />
              <rect x={X + c.x * cw + 1.5} y={Y + c.y * rh + 1.5} width={c.w * cw - 3} height="4" rx="2" className="fill-primary/30" />
            </g>
          ))}
        </g>
      ))}
      {pills.map(({ layout, x, width }, i) => (
        <g key={layout.id} data-way-pill={layout.id}>
          <rect x={x} y="124" width={width} height="17" rx="8.5" className="fill-muted-foreground/10" />
          <rect
            x={x}
            y="124"
            width={width}
            height="17"
            rx="8.5"
            className={`${i === 0 ? 'ia-cycle ia-first' : 'ia-cycle'} fill-primary/20 stroke-primary`}
            strokeWidth="1"
            style={after(i * 2)}
          />
          <text x={x + width / 2} y="135" textAnchor="middle" className="fill-foreground" fontSize={PILL_FONT} fontWeight="500">
            {layout.name}
          </text>
        </g>
      ))}
    </Art>
  )
}
