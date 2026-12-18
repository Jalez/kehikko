import { Plug, Unplug } from 'lucide-react'
import type { AgentAwareness } from '@/host/registry.ts'
import { toolsSaid } from './toolsSaid.ts'
import { IconButton } from './IconButton.tsx'

/* Apart from the window (`Tools.tsx`, which says why it is drawn as it is), so the window loads when first opened. */
/** The control on the container header. It opens the window below. */
export function ToolsMark({
  agent,
  name,
  about = 'module',
  onOpen,
}: {
  /** What the sweep read from the agent's configuration. `undefined` draws nothing. */
  agent: AgentAwareness | undefined
  name: string
  /** Whose door: a module's, or the host's own. Only the wording differs. */
  about?: 'module' | 'host'
  onOpen(): void
}) {
  const said = toolsSaid(agent, name, about)
  if (!said) return null
  const { wrong, label, title } = said

  return (
    <IconButton
      label={title}
      about={label}
      side="bottom"
      /* `pointer-events-auto` explicitly. The container is `pointer-events-none` so
           the module's page shows through it, and every part that has to be
           pressed opts back in one at a time — see the essay in `Container.tsx`. A
           control that forgot this looks perfectly normal and is dead. */
      className={
          wrong
            ? 'text-foreground pointer-events-auto size-6 cursor-default'
            : 'text-muted-foreground hover:text-foreground pointer-events-auto size-6 cursor-default'
        }
      /* Stops the grid reading the press as the start of a drag, which would
           make this button unpressable. */
      onMouseDown={(event) => event.stopPropagation()}
      onClick={onOpen}
    >
      {wrong ? <Unplug className="size-3" /> : <Plug className="size-3" />}
    </IconButton>
  )
}
