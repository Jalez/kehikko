import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { TASK_AGENT_SAID } from '@/shared/adoption.ts'
import { AgentCubes } from './KehikkoSettings.tsx'

/**
 * Which agent does it, asked by a dialog of the host's when two or more on the kehikko can and none is
 * its primary (`taskAgentFor`): the cubes, and whether the one chosen becomes the kehikko's primary agent
 * (`primary` null: none of them can, since none is on the kehikko). Every dialog that starts an agent asks
 * with this, so there is one choice and one place it is kept (Kehikko settings).
 */
export function AgentPick({
  id,
  agents,
  title,
  label,
  picked,
  onPick,
  primary,
  onPrimary,
}: {
  /** The id of the "make it primary" box: one per dialog. */
  id: string
  agents: readonly { module: string; name: string }[]
  title: string
  /** What the group of cubes is called to a screen reader. */
  label: string
  picked: string | null
  onPick(module: string): void
  primary: boolean | null
  onPrimary(on: boolean): void
}) {
  return (
    <div className="flex flex-col gap-3" data-agent-pick="">
      <div>
        <p className="text-sm font-medium">{title}</p>
        <p className="text-muted-foreground mt-1 text-xs leading-relaxed">{primary === null ? TASK_AGENT_SAID.elsewhere : TASK_AGENT_SAID.lede}</p>
      </div>
      <AgentCubes agents={agents.map((one) => ({ id: one.module, name: one.name, icon: null }))} picked={picked} onPick={onPick} label={label} />
      {primary === null ? null : (
        <div className="flex items-start gap-2" data-agent-becomes="">
          <Checkbox id={id} checked={primary} onCheckedChange={(on) => onPrimary(on === true)} />
          <div className="flex flex-col gap-1">
            <Label htmlFor={id} className="text-sm font-normal">
              {TASK_AGENT_SAID.primary}
            </Label>
            <p className="text-muted-foreground text-xs leading-relaxed">{TASK_AGENT_SAID.becomes}</p>
          </div>
        </div>
      )}
    </div>
  )
}
