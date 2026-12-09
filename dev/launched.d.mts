/** Types of `launched.mjs`, for the test suite (`test/launched.ts`). */
export declare const UNLAUNCHED: string
export declare function cookieFor(secret: string): string
export declare function carryLaunch(secretOf: (port: number) => string | null): void
