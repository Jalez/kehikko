import type { ModuleContext } from 'kehikot-module-protocol'
import { Crown } from 'lucide-react'
import { PRIMARY_CROWN, SECONDARY_CROWN } from '@/shared/kehikkoSettings.ts'

export type AgentRole = NonNullable<ModuleContext['agentRole']>

export function SilverCrown({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`text-silver ${className}`} aria-hidden fill="currentColor">
      <path d="M1 4l5 7 3-8 3 8 3-8 3 8 5-7-3 13H4zM4 19h16v3H4z" />
    </svg>
  )
}

export function AgentBadge({ role, small = false }: { role: AgentRole; small?: boolean }) {
  const label = role === 'primary' ? PRIMARY_CROWN : SECONDARY_CROWN
  return (
    <span role="img" aria-label={label} title={label} data-primary-badge={role === 'primary' ? '' : undefined}
      data-secondary-badge={role === 'secondary' ? '' : undefined}
      className={`bg-card pointer-events-none inline-flex shrink-0 rounded-sm ${small ? 'size-3' : 'size-4'}`}>
      {role === 'primary' ? <Crown className="text-gold size-full" fill="currentColor" aria-hidden /> : <SilverCrown className="size-full" />}
    </span>
  )
}
