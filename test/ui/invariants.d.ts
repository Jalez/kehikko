/** Types of `test/ui/invariants.js` (plain JavaScript, so the browser can run its text). */
export interface Violation {
  rule: string
  where: string
  detail: string
}
export interface CheckOptions {
  layout?: boolean
  scope?: ParentNode
}
export const RULES: string[]
export function mask(text: string): string
export function where(el: Element): string
export function axeSaid(target: unknown): string
export function accessibleName(el: Element): string
export function checkUi(doc: Document, options?: CheckOptions): Violation[]
export function watchUi(win: Window, send: (found: Violation[]) => void): { flush(): Promise<Violation[]>; found(): Violation[] }
