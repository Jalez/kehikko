import { ChevronDown, ChevronUp, Maximize2 } from 'lucide-react'

import type { Collapse } from '@/shared/appearance.ts'
import { foldHint, tileHint } from '@/host/folds.ts'
import type { FoldRows } from '@/shared/rows.ts'
import { IconButton } from './IconButton.tsx'

/**
 * Fold a container, make it a tile, or open it again: the collapse button (^).
 *
 * What a press on an open container does is Settings › Appearance's, the same for every container
 * (`shared/appearance.ts`): fold it to its header, or make it a tile (`shared/columns.ts`). How far a
 * fold goes is Appearance's too, and `rows` only says in its words where the fold goes. A folded
 * container's press unfolds it and a tile's restores it, whatever the setting says now, so the
 * press that undoes a state is always the one on this button.
 */
/** What a press on the fold control does and says, for the button and for its "⋯" row under `FOLD_IN_MENU_BELOW`. */
export function foldAct({ collapsed, tiled = false, makes = 'fold', foldedBy, rows, onCollapse, onTile = () => {} }: FoldProps): { label: string; press(): void } {
  const tile = tiled || (!collapsed && makes === 'tile')
  const label = tile
    ? (tiled ? 'restore this container from its tile' : 'make this container a tile') + (foldedBy ? ` — ${tiled ? 'made a tile' : 'put back'} by ${foldedBy}` : '')
    : (collapsed ? 'unfold this container' : rows === 2 ? 'fold this container down to its header and footer' : 'fold this container down to its header')
      + (foldedBy ? ` — ${collapsed ? 'folded' : 'unfolded'} by ${foldedBy}` : '')
  return { label, press: () => (tiled ? onTile(false) : collapsed ? onCollapse(false) : makes === 'tile' ? onTile(true) : onCollapse(true)) }
}

export type FoldProps = {
  collapsed: boolean
  /** Drawn as a tile now: this button is its restore control. */
  tiled?: boolean
  /** What a press on an open container does (Settings › Appearance). */
  makes?: Collapse
  foldedBy: string | null
  /** How far a press folds, as drawn: two rows only where the footer is drawn and Appearance says two. */
  rows: FoldRows
  onCollapse(collapsed: boolean): void
  onTile?(tiled: boolean): void
}

export function FoldControl(props: FoldProps) {
  const { collapsed, tiled = false, makes = 'fold', foldedBy, rows } = props
  const { label, press } = foldAct(props)
  return <FoldButton {...{ collapsed, tiled, makes, foldedBy, rows, label, press }} />
}

function FoldButton({
  collapsed,
  tiled,
  makes,
  foldedBy,
  rows,
  label,
  press,
}: Omit<FoldProps, 'onCollapse' | 'onTile'> & { label: string; press(): void }) {
  const tile = tiled || (!collapsed && makes === 'tile')
  const shut = collapsed || tiled
  const className = foldedBy
    ? 'bg-primary text-primary-foreground hover:bg-primary/85 hover:text-primary-foreground size-6 cursor-default'
    : shut
      ? 'text-foreground size-6 cursor-default'
      : 'text-muted-foreground hover:text-foreground size-6 cursor-default'
  /* The same ^ on an open container whichever it does (the tooltip says which); a tile's restore is its own mark. */
  const icon = tiled ? <Maximize2 className="size-3" /> : collapsed ? <ChevronDown className="size-3" /> : <ChevronUp className="size-3" />
  return (
    <IconButton
      label={label}
      about={tile ? tileHint(tiled === true, foldedBy) : foldHint(collapsed, foldedBy, rows)}
      side="left"
      aria-expanded={!shut}
      data-tour="fold"
      data-fold-rows={collapsed ? rows : undefined}
      data-collapse-makes={tile ? 'tile' : 'fold'}
      data-tiled={tiled ? 'true' : undefined}
      data-folded-by={foldedBy ?? undefined}
      className={className}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={press}
    >
      {icon}
    </IconButton>
  )
}
