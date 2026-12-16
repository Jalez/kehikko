/** Types of `test/ui/invariants.js` (plain JavaScript, so the browser can run its text). */
export interface Violation {
  rule: string
  where: string
  who: string
  inside: string[]
  detail: string
}
export interface CheckOptions {
  layout?: boolean
  scope?: ParentNode
}
export const RULES: string[]
export function mask(text: string): string
export function where(el: Element): string
export function whoIs(el: Element): string
export function insideOf(el: Element): string[]
export function violation(rule: string, el: Element | string, detail: string): Violation
export function axeSaid(target: unknown): string
export function accessibleName(el: Element): string
export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}
export interface Page {
  scrollWidth: number
  scrollHeight: number
  width: number
  height: number
}
export function kehikkoFits(canvas: Box, boxes: Box[], page: Page): { at: number; detail: string }[]
export function checkUi(doc: Document, options?: CheckOptions): Violation[]
export function watchUi(win: Window, send: (found: Violation[]) => void): { flush(): Promise<Violation[]>; found(): Violation[] }
