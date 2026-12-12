import { cn } from '@/lib/utils'
import { motionOf } from '@/host/coverMotion.ts'
import { ModuleIcon, useModuleIconKey } from './ModuleIcon.tsx'

/**
 * The module's own icon, moving in the module's own way while its page is on its way
 * (`host/coverMotion.ts`). What every cover draws, at every size: the full cover, the small one, the
 * line, an icon-only cover and the folded header's chip. Decorative: the sentence beside it, or the
 * label of an icon-only cover, says what it means.
 *
 * The parts each motion needs are always drawn and `src/waiting.css` shows only the motion's own, so
 * a module whose icon arrives late changes a data attribute, not the tree. Still under
 * `prefers-reduced-motion`: the icon alone, at rest.
 */
export function CoverIcon({ id, name, className }: { id: string; name: string; className?: string }) {
  const icon = useModuleIconKey(id)
  const { motion, seconds, offset } = motionOf(id, icon)
  const drawn = <ModuleIcon id={id} name={name} className="size-full" />
  return (
    <span
      className={cn('cover-motion text-muted-foreground relative inline-flex shrink-0', className)}
      data-cover-icon={id}
      data-cover-motion={motion}
      style={{ '--cover-cycle': `${seconds}s`, '--cover-offset': `-${offset}s` } as React.CSSProperties}
      aria-hidden
    >
      <span className="cover-ring" />
      <span className="cover-ring" />
      <span className="cover-orbit" />
      <span className="cover-glyph">{drawn}</span>
      <span className="cover-sweep">
        <span className="cover-glyph">{drawn}</span>
      </span>
      <span className="cover-shadow" />
    </span>
  )
}
