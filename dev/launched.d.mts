/** Types of `launched.mjs`, for the test suite (`test/launched.ts`). */
export declare const UNLAUNCHED: string
export declare function cookieFor(secret: string): string
export declare function carryLaunch(secretOf: (port: number) => string | null): void
export interface DriveCookie { name: string; value: string; domain: string; path: string; httpOnly: boolean; sameSite: 'Strict' }
export declare function cookieForRunning(pageUrl: string, env?: Record<string, string | undefined>): DriveCookie | null
export declare function sessionForRunning(pageUrl: string, env?: Record<string, string | undefined>): DriveCookie
