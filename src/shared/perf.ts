/**
 * "Record performance", as the host (`server/base/perfRecorder.ts`) and the page (`src/host/perfClient.ts`) both
 * say it: the recorder's state and the window a press records.
 */

export type PerfState =
  | { state: 'idle' }
  | { state: 'recording'; startedAt: string; endsAt: number; ms: number; by: string }
  | { state: 'saving'; startedAt: string }
  | { state: 'saved'; dir: string; at: string; stoppedEarly: boolean; summary: string }
  | { state: 'failed'; why: string }

/** The window a press records, in seconds. */
export const PRESS_SECONDS = 120
