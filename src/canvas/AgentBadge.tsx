import { Crown } from 'lucide-react'
import { PRIMARY_CROWN, SECONDARY_CROWN, TERTIARY_CROWN, type agentRoleFor } from '@/shared/kehikkoSettings.ts'

export type AgentRole = NonNullable<ReturnType<typeof agentRoleFor>>
export const roleLabel = { primary: PRIMARY_CROWN, secondary: SECONDARY_CROWN, tertiary: TERTIARY_CROWN }

export function SilverCrown({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`text-silver ${className}`} aria-hidden fill="currentColor">
      <path d="M1 4l5 7 3-8 3 8 3-8 3 8 5-7-3 13H4zM4 19h16v3H4z" />
    </svg>
  )
}

export function AgentBadge({ role, small = false }: { role: AgentRole; small?: boolean }) {
  const label = roleLabel[role]
  return (
    <span role="img" aria-label={label} title={label} data-primary-badge={role === 'primary' ? '' : undefined}
      data-tertiary-badge={role === 'tertiary' ? '' : undefined}
      data-secondary-badge={role === 'secondary' ? '' : undefined}
      className={`bg-card pointer-events-none inline-flex shrink-0 rounded-sm ${small ? 'size-3' : 'size-4'}`}>
      {role !== 'secondary' ? <Crown className={role === 'primary' ? 'text-gold size-full' : 'size-full text-orange-700 dark:text-orange-400'} fill="currentColor" aria-hidden /> : <SilverCrown className="size-full" />}
    </span>
  )
}
