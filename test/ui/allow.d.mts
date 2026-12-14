/** Types of `test/ui/allow.mjs`. */
export interface Allowed {
  rule: string
  who: string
  within?: string
  why: string
  ref?: string
}
export interface Seen {
  rule: string
  who?: string
  where?: string
  inside?: readonly string[]
}
export const ALLOWLIST: string
export function readAllowlist(text?: string): Allowed[]
export function allowedBy(list: readonly Allowed[], one: Seen): Allowed | null
export function allowed(one: Seen): boolean
