import type { ReactNode } from 'react'

/** The picture's frame: a rounded panel in the muted colour, the drawing inside it. A module's picture uses it too (`ModuleArt.tsx`). */
export function Art({ label, children }: { label: string; children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 320 150"
      className="intro-art bg-muted/40 h-36 w-full rounded-md border sm:h-40"
      role="img"
      aria-label={label}
      data-intro-picture=""
    >
      {children}
    </svg>
  )
}
