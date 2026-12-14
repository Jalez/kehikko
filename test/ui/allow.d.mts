/** Types of `test/ui/allow.mjs`. */
export interface Allowed {
  rule: string
  where: string
  why: string
  ref?: string
}
export const ALLOWLIST: string
export function readAllowlist(text?: string): Allowed[]
export function allowedBy(list: readonly Allowed[], one: { rule: string; where: string }): Allowed | null
export function allowed(one: { rule: string; where: string }): boolean
